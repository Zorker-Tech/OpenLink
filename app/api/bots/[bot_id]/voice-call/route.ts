import { getBot } from '@/lib/bots'
import { readBoundedBody } from '@/lib/read-bounded-body'
import { botVoiceCall } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

export async function POST(request: Request, { params }: { params: Promise<{ bot_id: string }> }) {
  const reply = (payload: object, status = 200) => Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return reply({ status: 'unauthorized' }, 401)
  const { bot_id } = await params
  const bot = await getBot(supabase, user.id, bot_id)
  if (!bot || bot.kind !== 'bot') return reply({ status: 'not-found' }, 404)

  try {
    const body = await readBoundedBody(request, 80 * 1024)
    if (!body) return reply({ status: 'invalid' }, 413)
    const input = JSON.parse(body.toString('utf8'))
    if (!input || typeof input !== 'object' || !['status', 'start', 'connected', 'end'].includes(input.action)) {
      return reply({ status: 'invalid' }, 400)
    }
    const result = await botVoiceCall({
      action: input.action, callId: input.callId, offer: input.offer, reason: input.reason,
      userId: user.id, agentId: bot.workAgentId, name: bot.name, description: bot.description,
    })
    const status = result.status === 'invalid' ? 400 : result.status === 'busy' ? 409 : result.status === 'failed' ? 502 : 200
    return reply(result, status)
  } catch {
    return reply({ status: 'failed' }, 502)
  }
}
