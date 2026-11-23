import { getBot } from '@/lib/bots'
import { readBoundedBody } from '@/lib/read-bounded-body'
import { isLocalRuntime } from '@/lib/runtime-mode.server'
import { configureAccountVault } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

type WorkspaceNameRow = { name: string }
type VaultBotRow = { id: string; name: string; workspace: WorkspaceNameRow | WorkspaceNameRow[] | null }

async function vault(input: Record<string, unknown>) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ error: 'AUTH_REQUIRED' }, 401)
  if (!isLocalRuntime()) return json({ error: 'VAULT_REQUIRES_LOCAL_RUNTIME' }, 404)
  try {
    let request = input
    if (input.action === 'grant') {
      if (typeof input.botId !== 'string' || typeof input.id !== 'string' || typeof input.origin !== 'string'
        || typeof input.updatedAt !== 'number' || !Number.isSafeInteger(input.updatedAt)) return json({ error: 'INVALID_VAULT_REQUEST' }, 400)
      const bot = await getBot(supabase, user.id, input.botId)
      if (!bot || bot.kind !== 'bot') return json({ error: 'VAULT_BOT_NOT_FOUND' }, 404)
      request = { action: 'grant', id: input.id, origin: input.origin, updatedAt: input.updatedAt, botId: bot.id, workspaceId: bot.workspaceId }
    }

    const [result, ownedBots] = await Promise.all([
      configureAccountVault(user.id, request),
      input.action === 'list' ? supabase.schema('openlink').from('bots')
        .select('id,name,workspace:workspaces(name)').eq('user_id', user.id).eq('kind', 'bot').order('name') : null,
    ])
    if (result.error) {
      const status = result.error === 'VAULT_LOGIN_NOT_FOUND' ? 404 : result.error === 'VAULT_LOGIN_CHANGED' ? 409 : 400
      return json({ error: result.error }, status)
    }
    if (ownedBots?.error) throw ownedBots.error
    const rows = ownedBots?.data as VaultBotRow[] | null | undefined
    const bots = rows?.map(({ id, name, workspace }) => {
      const row = Array.isArray(workspace) ? workspace[0] : workspace
      return { id, name, workspaceName: row?.name ?? null }
    })
    return json({ logins: result.logins ?? [], ...(bots ? { bots } : {}) })
  } catch {
    return json({ error: 'VAULT_UNAVAILABLE' }, 503)
  }
}

export async function GET() {
  return vault({ action: 'list' })
}

export async function POST(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json({ error: 'INVALID_VAULT_REQUEST' }, 415)
  const body = await readBoundedBody(request, 16_384).catch(() => null)
  if (!body) return json({ error: 'INVALID_VAULT_REQUEST' }, 413)
  let value: unknown
  try { value = JSON.parse(body.toString('utf8')) } catch { return json({ error: 'INVALID_VAULT_REQUEST' }, 400) }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return json({ error: 'INVALID_VAULT_REQUEST' }, 400)
  const input = value as Record<string, unknown>
  if (input.action !== 'save' && input.action !== 'remove' && input.action !== 'grant' && input.action !== 'revoke') return json({ error: 'INVALID_VAULT_REQUEST' }, 400)
  return vault(input)
}
