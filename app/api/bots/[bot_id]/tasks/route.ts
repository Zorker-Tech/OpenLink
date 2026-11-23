import { getBot } from '@/lib/bots'
import { projectBotTasks, projectBotTaskDetails, type BotTaskSource } from '@/lib/bot-task-history'
import { getBotAgentAutomations, getBotAsyncTasks, getBotInspiration, getBotSubagentOutline, getBotSubagents } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

export async function GET(request: Request, { params }: { params: Promise<{ bot_id: string }> }) {
  const reply = (payload: object, status = 200) => Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return reply({ status: 'unauthorized' }, 401)
  const { bot_id } = await params
  const bot = await getBot(supabase, user.id, bot_id)
  if (!bot) return reply({ status: 'not-found' }, 404)

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
  const subagentId = new URL(request.url).searchParams.get('subagent')
  if (subagentId !== null) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(subagentId)) return reply({ status: 'invalid' }, 400)
    try {
      const subagents = await getBotSubagents(bot.workAgentId, signal)
      const owned = Array.isArray(subagents) && subagents.some(item => item?.subagentId === subagentId)
      if (!owned) return reply({ status: 'not-found' }, 404)
      return reply(projectBotTaskDetails(await getBotSubagentOutline(bot.workAgentId, subagentId, signal)))
    } catch {
      return reply({ status: 'unavailable' }, 502)
    }
  }

  const sources: [BotTaskSource, Promise<unknown>][] = [
    ['async', getBotAsyncTasks(bot.workAgentId, signal)],
    ['subagents', getBotSubagents(bot.workAgentId, signal)],
    ['routines', getBotAgentAutomations(bot.workAgentId, signal)],
    ['proactive', getBotInspiration(bot.workAgentId, signal)],
  ]
  const results = await Promise.allSettled(sources.map(([, value]) => value))
  const snapshot: Partial<Record<BotTaskSource, unknown>> = {}
  const unavailable: BotTaskSource[] = []
  sources.forEach(([source], index) => {
    const result = results[index]
    if (result?.status === 'fulfilled') snapshot[source] = result.value
    else unavailable.push(source)
  })
  if (unavailable.length === sources.length) return reply({ status: 'unavailable' }, 502)
  return reply({ tasks: projectBotTasks(snapshot), unavailable })
}
