import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { EncryptedStateStore, record } from './bot-connector-store.ts'
import type { BotRuntimeBinding } from './bot-runtime-store.ts'

type LoginGrant = { botId: string; workspaceId: string }

type Login = {
  id: string
  name: string
  origin: string
  username: string
  password: string
  updatedAt: number
  grants?: LoginGrant[]
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function normalizedId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null
}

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

  private logins(owner: string) {
    const file = join(this.path, owner, 'logins.enc')
    const scope = `account-vault:${owner}`
    return {
      entries: this.encrypted.read<Login[]>(file, scope, []),
      write: (entries: Login[]) => this.encrypted.write(file, scope, entries),
    }
  }

  async fillLogin(
    binding: Pick<BotRuntimeBinding, 'userId' | 'botId' | 'workspaceId'>,
    input: Record<string, unknown>,
    fill: (login: { origin: string; url: string; username: string; password: string }) => Promise<{ outcome: string }>,
  ): Promise<{ outcome: string }> {
    const owner = normalizedId(binding.userId)
    const botId = normalizedId(binding.botId)
    const workspaceId = normalizedId(binding.workspaceId)
    const { url, loginName } = input
    const origin = loginOrigin(url)
    if (!owner || !botId || !workspaceId || typeof url !== 'string' || !origin?.startsWith('https://')
      || (loginName !== undefined && (typeof loginName !== 'string' || !loginName.trim() || loginName.length > 150))) {
      return { outcome: 'invalid' }
    }
    const matches = this.logins(owner).entries.filter(login => login.origin === origin
      && (loginName === undefined || login.name === loginName.trim())
      && login.grants?.some(grant => grant.botId === botId && grant.workspaceId === workspaceId))
    if (matches.length === 0) return { outcome: 'access-required' }
    if (matches.length !== 1) return { outcome: 'select-login' }
    const [{ username, password }] = matches
    return fill({ origin, url: new URL(url).href, username, password })
  }

  configure(input: unknown, requestLoginId?: string) {
    const args = record(input)
    const owner = normalizedId(args.userId)
    if (!owner) return { error: 'INVALID_VAULT_REQUEST' }
    const { entries: current, write } = this.logins(owner)
    const project = (entries: Login[]) => entries.map(({ id, name, origin, username, updatedAt, grants }) => ({
      id, name, origin, username, updatedAt, ...(grants?.length ? { authorizedBotIds: grants.map(grant => grant.botId) } : {}),
    }))
    if (args.action === 'list') return { logins: project(current) }

    const previous = current.find(item => item.id === args.id)
    if (args.action === 'remove') {
      if (!previous) return { error: 'VAULT_LOGIN_NOT_FOUND' }
      const next = current.filter(item => item.id !== previous.id)
      write(next)
      return { logins: project(next) }
    }
    if (args.action === 'grant' || args.action === 'revoke') {
      if (!previous) return { error: 'VAULT_LOGIN_NOT_FOUND' }
      const botId = normalizedId(args.botId)
      if (!botId) return { error: 'INVALID_VAULT_REQUEST' }
      const grants = (previous.grants ?? []).filter(grant => grant.botId !== botId)
      if (args.action === 'grant') {
        const workspaceId = normalizedId(args.workspaceId)
        if (!workspaceId || !previous.origin.startsWith('https://')) return { error: 'INVALID_VAULT_REQUEST' }
        if (args.origin !== previous.origin || args.updatedAt !== previous.updatedAt) return { error: 'VAULT_LOGIN_CHANGED' }
        if (previous.grants?.some(grant => grant.botId === botId && grant.workspaceId === workspaceId)) return { logins: project(current) }
        grants.push({ botId, workspaceId })
      }
      const next = current.map(login => login.id === previous.id ? { ...login, grants } : login)
      write(next)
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

    const login: Login = {
      id: previous?.id ?? requestLoginId ?? randomUUID(),
      name, origin, username, password,
      updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1),
      ...(previous?.origin === origin && previous.username === username && previous.grants?.length ? { grants: previous.grants } : {}),
    }
    const next = [login, ...current.filter(item => item.id !== login.id)]
    write(next)
    return { logins: project(next) }
  }
}
