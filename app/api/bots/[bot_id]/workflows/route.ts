import { getBot } from '@/lib/bots'
import { BotRuntimeError, warmBotRuntime } from '@/lib/bot-runtime.server'
import { readBoundedBody } from '@/lib/read-bounded-body'
import { configureBotWorkflows } from '@/lib/work-host-client.server'
import { parseBotWorkflowAction, type BotWorkflowAction } from '@/services/work-host/source/shared/bot-workflows'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

type Context = { params: Promise<{ bot_id: string }> }
const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

async function configure(context: Context, input: BotWorkflowAction) {
  const { bot_id } = await context.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ status: 'unauthorized' }, 401)
  const bot = await getBot(supabase, user.id, bot_id)
  if (!bot || bot.kind !== 'bot') return json({ status: 'not-found' }, 404)

  try {
    if (input.action === 'run') await warmBotRuntime(supabase, user.id, bot)
    const result = await configureBotWorkflows(bot.workAgentId, input)
    const status = { ok: 200, accepted: 202, invalid: 400, 'not-found': 404, disabled: 409, limit: 409 }[result.status]
    return json(result, status)
  } catch (error) {
    if (error instanceof BotRuntimeError) return json({ status: 'runtime-unavailable', code: error.code }, error.status)
    return json({ status: 'unavailable' }, 503)
  }
}

export async function GET(_request: Request, context: Context) {
  return configure(context, { action: 'list' })
}

export async function POST(request: Request, context: Context) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return json({ status: 'invalid' }, 415)
  }
  const body = await readBoundedBody(request, 80_000).catch(() => null)
  if (!body) return json({ status: 'invalid' }, 413)
  let input: BotWorkflowAction | null
  try {
    input = parseBotWorkflowAction(JSON.parse(body.toString('utf8')))
  } catch {
    return json({ status: 'invalid' }, 400)
  }
  if (!input || input.action === 'list') return json({ status: 'invalid' }, 400)
  return configure(context, input)
}
