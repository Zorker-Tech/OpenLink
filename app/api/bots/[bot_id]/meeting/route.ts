import { botMeeting } from '@/lib/work-host-client.server'
import { ensureBotRuntimeProjection, getBot } from '@/lib/bots'
import { queueBotPrompt, warmBotRuntime } from '@/lib/bot-runtime.server'
import { readBoundedBody } from '@/lib/read-bounded-body'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

export async function POST(request: Request, { params }: { params: Promise<{ bot_id: string }> }) {
  const reply = (status: string, code = 200) => Response.json({ status }, { status: code, headers: { 'Cache-Control': 'no-store' } })
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') return reply('invalid', 415)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return reply('unauthorized', 401)
  const { bot_id } = await params
  const bot = await getBot(supabase, user.id, bot_id)
  if (!bot || bot.kind !== 'bot') return reply('not-found', 404)

  try {
    const body = await readBoundedBody(request, 3 * 1024 * 1024)
    if (!body) return reply('invalid', 413)
    const input = JSON.parse(body.toString('utf8'))
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reply('invalid', 400)
    const { action, meetingId, index, durationMs, title, total, upload } = input
    if (typeof meetingId !== 'string' || !/^[a-f0-9-]{36}$/.test(meetingId)) return reply('invalid', 400)
    if (action === 'summarize') {
      const meeting = await botMeeting({ action: 'read', agentId: bot.workAgentId, meetingId })
      if (meeting.status !== 'done') return reply('not-found', 404)
      const current = await ensureBotRuntimeProjection(supabase, user.id, bot)
      await warmBotRuntime(supabase, user.id, current)
      const message = 'Summarize the saved meeting ' + meetingId + '. Use ReadMeeting to read all available parts. Report decisions and action items, identify owners or deadlines only if stated, and disclose missing parts.'
      const receipt = await queueBotPrompt(current, message, 'meeting-summary-' + meetingId)
      return receipt.accepted ? reply('queued') : reply('failed', 502)
    }
    if (action !== 'part' && action !== 'finish') return reply('invalid', 400)
    const result = await botMeeting({ action, agentId: bot.workAgentId, meetingId, index, durationMs, title, total, upload })
    return result.status === 'saved' ? reply('saved') : reply('invalid', 400)
  } catch {
    return reply('failed', 502)
  }
}
