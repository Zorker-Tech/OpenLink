import { readBoundedBody } from '@/lib/read-bounded-body'
import { isLocalRuntime } from '@/lib/runtime-mode.server'
import { configureAccountVault } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

async function vault(input: Record<string, unknown>) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ error: 'AUTH_REQUIRED' }, 401)
  if (!isLocalRuntime()) return json({ error: 'VAULT_REQUIRES_LOCAL_RUNTIME' }, 404)
  try {
    const result = await configureAccountVault(user.id, input)
    if (result.error) return json({ error: result.error }, result.error === 'VAULT_LOGIN_NOT_FOUND' ? 404 : 400)
    return json({ logins: result.logins ?? [] })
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
  if (input.action !== 'save' && input.action !== 'remove') return json({ error: 'INVALID_VAULT_REQUEST' }, 400)
  return vault(input)
}
