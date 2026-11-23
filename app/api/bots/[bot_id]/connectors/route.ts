import { getBot } from '@/lib/bots'
import { isLocalRuntime } from '@/lib/runtime-mode.server'
import { configureBotConnectors } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'
import { readBoundedBody } from '@/lib/read-bounded-body'

export const runtime = 'nodejs'

const actions = new Set(['save-mcp', 'remove-mcp', 'check-mcp', 'save-channel', 'remove-channel'])
const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

type Context = { params: Promise<{ bot_id: string }> }

async function configure(context: Context, input: Record<string, unknown>) {
  if (!isLocalRuntime()) return json({ error: 'CONNECTORS_REQUIRE_LOCAL_RUNTIME' }, 404)
  const { bot_id } = await context.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ error: 'AUTH_REQUIRED' }, 401)
  const bot = await getBot(supabase, user.id, bot_id)
  if (!bot || bot.kind !== 'bot') return json({ error: 'BOT_NOT_FOUND' }, 404)
  try {
    const result = await configureBotConnectors({ ...input, agentId: bot.workAgentId, botId: bot.id })
    if (result.error) return json({ error: result.error }, result.error === 'CONNECTOR_NOT_FOUND' ? 404 : 400)
    return json({ ...result, eventAgentId: bot.workAgentId })
  } catch {
    return json({ error: 'CONNECTORS_UNAVAILABLE' }, 503)
  }
}

export async function GET(_request: Request, context: Context) {
  return configure(context, { action: 'list' })
}

export async function POST(request: Request, context: Context) {
  if ((request.headers.get('content-type') ?? '').split(';')[0] !== 'application/json') {
    return json({ error: 'INVALID_CONNECTOR_REQUEST' }, 415)
  }
  const body = await readBoundedBody(request, 16_384).catch(() => null)
  if (!body) return json({ error: 'INVALID_CONNECTOR_REQUEST' }, 413)
  let input: Record<string, unknown>
  try {
    input = JSON.parse(body.toString('utf8')) as Record<string, unknown>
  } catch {
    return json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400)
  }
  if (!input || typeof input.action !== 'string' || !actions.has(input.action)) {
    return json({ error: 'INVALID_CONNECTOR_REQUEST' }, 400)
  }
  return configure(context, input)
}
