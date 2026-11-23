import { appendBotConfirmationResolved, ensureBotRuntimeProjection, getBot } from '@/lib/bots'
import { BotRuntimeError, respondBotConfirmation } from '@/lib/bot-runtime.server'
import { pendingBotConfirmationsFromWorkHostEntries } from '@/lib/bot-confirmations'
import { readBoundedBody } from '@/lib/read-bounded-body'
import { getBotAgentTranscriptTail } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

function errorResponse(code: string, status: number, retryable = false) {
  return Response.json({ error: { code, message: code, retryable } }, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

type ConfirmationResponse = { id: string; approved?: boolean; value?: string; computerHandoff?: true }

function parseBody(value: unknown): ConfirmationResponse {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_BODY')
  const body = value as Record<string, unknown>
  const id = typeof body.id === 'string' ? body.id : ''
  const approved = body.approved
  const text = body.value
  const computerHandoff = body.computerHandoff
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(id)) throw new Error('INVALID_BODY')
  if (approved !== undefined && typeof approved !== 'boolean') throw new Error('INVALID_BODY')
  if (text !== undefined && (typeof text !== 'string' || text.length > 100_000)) throw new Error('INVALID_BODY')
  if (approved === undefined && text === undefined) throw new Error('INVALID_BODY')
  if (approved !== undefined && text !== undefined) throw new Error('INVALID_BODY')
  if (computerHandoff !== undefined && (computerHandoff !== true || typeof approved !== 'boolean')) throw new Error('INVALID_BODY')
  return { id, ...(approved === undefined ? {} : { approved }), ...(text === undefined ? {} : { value: text }), ...(computerHandoff ? { computerHandoff: true } : {}) }
}

/**
 * Answer a Pi dialog waiting inside the Bot's worker. The answer goes through
 * Work-host's Bot runtime command; it is not a new prompt and it does not
 * address a Code session.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ bot_id: string }> },
) {
  const { bot_id: botId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return errorResponse('AUTH_REQUIRED', 401)
  const found = await getBot(supabase, user.id, botId)
  if (!found) return errorResponse('BOT_NOT_FOUND', 404)

  let body: ConfirmationResponse
  try {
    const raw = await readBoundedBody(request, 700_000)
    if (!raw) return errorResponse('INVALID_BODY', 413)
    body = parseBody(JSON.parse(raw.toString('utf8')))
  } catch {
    return errorResponse('INVALID_BODY', 400)
  }
  if (body.computerHandoff && found.kind === 'group') return errorResponse('BOT_HANDOFF_INVALID', 400)

  let bot: NonNullable<Awaited<ReturnType<typeof getBot>>>
  try {
    bot = await ensureBotRuntimeProjection(supabase, user.id, found)
  } catch (error) {
    console.error('[openlink-bots] runtime projection recovery failed', error)
    return errorResponse('BOT_PROJECTION_RECOVERY_FAILED', 503, true)
  }
  if (!bot.runtimeKey) return errorResponse('BOT_RUNTIME_NOT_READY', 409, true)

  let expired = false
  try {
    await respondBotConfirmation(bot, body)
  } catch (error) {
    if (error instanceof BotRuntimeError) {
      if (body.computerHandoff && error.status === 410) expired = true
      else return errorResponse(error.code, error.status, error.retryable)
    } else {
      console.error('[openlink-bots] Bot confirmation response failed', error)
      return errorResponse('BOT_CONFIRMATION_FAILED', 502, true)
    }
  }

  // Close the durable card after an accepted answer or an expired handoff.
  if (bot.kind === 'bot') {
    try {
      if (!expired || pendingBotConfirmationsFromWorkHostEntries(await getBotAgentTranscriptTail(bot.workAgentId))
        .some(request => request.id === body.id && request.inputKind === 'computer-handoff')) {
        await appendBotConfirmationResolved(supabase, user.id, bot, body.id)
      }
    } catch (error) {
      console.error('[openlink-bots] Bot confirmation resolution could not be recorded', error)
    }
  }
  return expired ? errorResponse('BOT_HANDOFF_ENDED', 410) : Response.json({ ok: true }, { status: 202, headers: { 'Cache-Control': 'no-store' } })
}
