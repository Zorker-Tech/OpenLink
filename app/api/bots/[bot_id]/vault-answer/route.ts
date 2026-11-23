import { BOT_CONFIRMATION_ID_PATTERN } from '@/lib/bot-confirmations'
import { appendBotConfirmationResolved, getBot } from '@/lib/bots'
import { readBoundedBody } from '@/lib/read-bounded-body'
import { isLocalRuntime } from '@/lib/runtime-mode.server'
import { submitBotVaultLogin } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(request: Request, context: { params: Promise<{ bot_id: string }> }) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json({ error: 'INVALID_VAULT_REQUEST' }, 415)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ error: 'AUTH_REQUIRED' }, 401)
  if (!isLocalRuntime()) return json({ error: 'VAULT_REQUIRES_LOCAL_RUNTIME' }, 404)
  const { bot_id: botId } = await context.params
  const bot = await getBot(supabase, user.id, botId)
  if (!bot || bot.kind !== 'bot') return json({ error: 'BOT_NOT_FOUND' }, 404)

  const raw = await readBoundedBody(request, 32_768).catch(() => null)
  if (!raw) return json({ error: 'INVALID_VAULT_REQUEST' }, 413)
  let input: unknown
  try { input = JSON.parse(raw.toString('utf8')) } catch { return json({ error: 'INVALID_VAULT_REQUEST' }, 400) }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return json({ error: 'INVALID_VAULT_REQUEST' }, 400)
  const { id, username, password } = input as Record<string, unknown>
  if (typeof id !== 'string' || !BOT_CONFIRMATION_ID_PATTERN.test(id) || typeof username !== 'string' || username.length > 256
    || typeof password !== 'string' || !password.length || password.length > 4096) return json({ error: 'INVALID_VAULT_REQUEST' }, 400)

  try {
    const result = await submitBotVaultLogin({ agentId: bot.workAgentId, botId, workspaceId: bot.workspaceId, userId: user.id, id, username, password })
    if (result.outcome !== 'saved') {
      const status = result.outcome === 'invalid' ? 400 : result.outcome === 'unavailable' ? 503 : 409
      return json({ error: result.outcome === 'closed' ? 'VAULT_REQUEST_CLOSED' : 'VAULT_SAVE_FAILED' }, status)
    }
    await appendBotConfirmationResolved(supabase, user.id, bot, id).catch(() => undefined)
    return json({ saved: true, resumed: result.resumed === true })
  } catch {
    return json({ error: 'VAULT_SAVE_FAILED' }, 503)
  }
}
