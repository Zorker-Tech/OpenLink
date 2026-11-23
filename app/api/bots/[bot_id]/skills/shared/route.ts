import { getBot } from '@/lib/bots'
import { readBoundedBody } from '@/lib/read-bounded-body'
import { configureWorkspaceSkills } from '@/lib/work-host-client.server'
import { getAccessibleWorkspaceById } from '@/lib/workspaces'
import { parseWorkspaceSkillAction, type WorkspaceSkillAction } from '@/services/work-host/source/shared/workspace-skills'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

type Context = { params: Promise<{ bot_id: string }> }
const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

async function configure(request: Request, context: Context, input: WorkspaceSkillAction) {
  try {
    const { bot_id } = await context.params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return json({ status: 'unauthorized' }, 401)
    const bot = await getBot(supabase, user.id, bot_id)
    if (!bot || bot.kind !== 'bot') return json({ status: 'not-found' }, 404)
    const workspace = await getAccessibleWorkspaceById(supabase, bot.workspaceId)
    if (!workspace) return json({ status: 'not-found' }, 404)

    const actor = { agentId: bot.workAgentId, workspaceId: workspace.id, userId: user.id, botName: bot.name }
    const result = await configureWorkspaceSkills(actor, input, request.signal)
    const status = { ok: 200, invalid: 400, 'not-found': 404, forbidden: 403, limit: 409, conflict: 409 }[result.status]
    return json(result, status)
  } catch {
    return json({ status: 'unavailable' }, 503)
  }
}

export async function GET(request: Request, context: Context) {
  const id = new URL(request.url).searchParams.get('preview')
  const input = id === null ? { action: 'list' as const } : parseWorkspaceSkillAction({ action: 'preview', id })
  return input ? configure(request, context, input) : json({ status: 'invalid' }, 400)
}

export async function POST(request: Request, context: Context) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return json({ status: 'invalid' }, 415)
  const body = await readBoundedBody(request, 2_048).catch(() => null)
  if (!body) return json({ status: 'invalid' }, 413)
  let input: WorkspaceSkillAction | null
  try {
    input = parseWorkspaceSkillAction(JSON.parse(body.toString('utf8')))
  } catch {
    return json({ status: 'invalid' }, 400)
  }
  if (!input || input.action === 'list' || input.action === 'preview') return json({ status: 'invalid' }, 400)
  return configure(request, context, input)
}
