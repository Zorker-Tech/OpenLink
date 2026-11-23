import { isLocalRuntime } from '@/lib/runtime-mode.server'
import { receiveBotConnectorEvent } from '@/lib/work-host-client.server'
import { readBoundedBody } from '@/lib/read-bounded-body'

export const runtime = 'nodejs'

const LIMIT = 128 * 1024
const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: Request, context: { params: Promise<{ bot_id: string; provider: string }> }) {
  const { bot_id: botId, provider } = await context.params
  const agentId = new URL(request.url).searchParams.get('agent')
  if (!isLocalRuntime() || (provider !== 'github' && provider !== 'slack')
    || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(botId)
    || !agentId || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(agentId)) return json({ error: 'NOT_FOUND' }, 404)

  try {
    const body = await readBoundedBody(request, LIMIT)
    if (!body) return json({ error: 'INVALID_EVENT_BODY' }, 413)
    const headers = provider === 'slack'
      ? { signature: request.headers.get('x-slack-signature'), timestamp: request.headers.get('x-slack-request-timestamp') }
      : { signature: request.headers.get('x-hub-signature-256'), event: request.headers.get('x-github-event') }
    const result = await receiveBotConnectorEvent({ botId, agentId, provider, body: body.toString('base64'), headers })
    if (result.outcome === 'challenge') return json({ challenge: result.challenge })
    if (result.outcome === 'accepted') return json({ accepted: true }, 202)
    if (result.outcome === 'ignored') return json({ ignored: true })
    if (result.outcome === 'unauthorized') return json({ error: 'INVALID_EVENT_SIGNATURE' }, 401)
    return json({ error: 'BOT_CONNECTOR_UNAVAILABLE' }, 503)
  } catch {
    return json({ error: 'BOT_CONNECTOR_UNAVAILABLE' }, 503)
  }
}
