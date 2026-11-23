import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { EncryptedStateStore, record } from './bot-connector-store.ts'

type Login = {
  id: string
  name: string
  origin: string
  username: string
  password: string
  updatedAt: number
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function loginOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2_048) return null
  try {
    const url = new URL(value.trim())
    if (url.username || url.password || (url.protocol !== 'https:' && url.protocol !== 'http:')) return null
    return url.origin
  } catch {
    return null
  }
}

export class AccountVault {
  private readonly encrypted: EncryptedStateStore

  constructor(private readonly path: string) {
    this.encrypted = new EncryptedStateStore(join(path, 'vault.key'))
  }

  requestLoginId(botId: string, requestId: string): string {
    return `request-${createHash('sha256').update(botId).update('\0').update(requestId).digest('hex')}`
  }

  configure(input: unknown, requestLoginId?: string) {
    const args = record(input)
    if (typeof args.userId !== 'string' || !UUID.test(args.userId)) return { error: 'INVALID_VAULT_REQUEST' }
    const owner = args.userId.toLowerCase()
    const file = join(this.path, owner, 'logins.enc')
    const scope = `account-vault:${owner}`
    const current = this.encrypted.read<Login[]>(file, scope, [])
    const project = (entries: Login[]) => entries.map(({ id, name, origin, username, updatedAt }) => ({ id, name, origin, username, updatedAt }))
    if (args.action === 'list') return { logins: project(current) }

    const previous = current.find(item => item.id === args.id)
    if (args.action === 'remove') {
      if (!previous) return { error: 'VAULT_LOGIN_NOT_FOUND' }
      const next = current.filter(item => item.id !== previous.id)
      this.encrypted.write(file, scope, next)
      return { logins: project(next) }
    }
    if (args.action !== 'save') return { error: 'INVALID_VAULT_REQUEST' }
    if (requestLoginId && current.some(item => item.id === requestLoginId)) return { logins: project(current) }
    if (args.id !== undefined && !previous) return { error: 'VAULT_LOGIN_NOT_FOUND' }
    const name = typeof args.name === 'string' && args.name.length <= 150 ? args.name.trim() : ''
    const origin = loginOrigin(args.origin)
    const username = typeof args.username === 'string' && args.username.length <= 256 ? args.username : null
    const existingPassword = previous?.origin === origin && previous.username === username ? previous.password : undefined
    const password = args.password === undefined ? existingPassword : args.password
    if (!name || !origin || username === null || typeof password !== 'string' || !password.length || password.length > 4096) return { error: 'INVALID_VAULT_LOGIN' }

    const login: Login = { id: previous?.id ?? requestLoginId ?? randomUUID(), name, origin, username, password, updatedAt: Date.now() }
    const next = [login, ...current.filter(item => item.id !== login.id)]
    this.encrypted.write(file, scope, next)
    return { logins: project(next) }
  }
}
