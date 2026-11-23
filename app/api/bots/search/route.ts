import { listBots, resolveBotWorkspace } from '@/lib/bots'
import { searchBotHistory } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  const params = new URL(request.url).searchParams
  const slug = params.get('workspace')?.trim()
  const query = params.get('q')?.trim() ?? ''
  if (!slug || slug.length > 160 || query.length > 160) return reply({ status: 'invalid' }, 400)

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return reply({ status: 'unauthorized' }, 401)
  const workspace = await resolveBotWorkspace(supabase, slug)
  if (!workspace) return reply({ status: 'not-found' }, 404)

  try {
    if (!query) return reply({ hits: [] })
    const bots = await listBots(supabase, user.id, workspace.id)
    const botByAgent = new Map(bots.map(bot => [bot.workAgentId, bot.id]))
    if (!botByAgent.size) return reply({ hits: [] })
    const matches = await searchBotHistory([...botByAgent.keys()], query, request.signal)
    const hits = matches.flatMap(({ agentId, ...match }) => {
      const botId = botByAgent.get(agentId)
      return botId ? [{ ...match, botId }] : []
    })
    return reply({ hits })
  } catch {
    return reply({ status: 'unavailable' }, 502)
  }
}
