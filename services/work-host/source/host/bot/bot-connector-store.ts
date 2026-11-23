import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type ChannelProvider = 'github' | 'slack'
export type McpConnection = {
  id: string
  name: string
  url: string
  credentialHeader: string
  credential?: string
  checkedAt?: number
  toolCount?: number
}
export type ChannelConnection = {
  provider: ChannelProvider
  eventType: string
  scope: string
  instruction: string
  secret: string
}
type ConnectorSettings = { botId?: string; mcp: McpConnection[]; channels: ChannelConnection[] }

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

export function providerOf(value: unknown): ChannelProvider | null {
  return value === 'github' || value === 'slack' ? value : null
}

export function connectorSettingsView(settings: ConnectorSettings) {
  return {
    mcp: settings.mcp.map(({ id, name, url, credentialHeader, credential, checkedAt, toolCount }) => ({
      id, name, url, credentialHeader, hasCredential: Boolean(credential), checkedAt, toolCount,
    })),
    channels: settings.channels.map(({ provider, eventType, scope, instruction }) => ({ provider, eventType, scope, instruction })),
  }
}

export class EncryptedStateStore {
  constructor(private readonly keyPath: string) {}

  private key(): Buffer {
    const path = this.keyPath
    try {
      const key = readFileSync(path)
      if (key.length !== 32) throw new Error('Invalid state encryption key')
      return key
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const temp = path + '.' + randomUUID()
    const key = randomBytes(32)
    try {
      writeFileSync(temp, key, { mode: 0o600, flag: 'wx' })
      try {
        linkSync(temp, path)
        return key
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        return this.key()
      }
    } finally {
      rmSync(temp, { force: true })
    }
  }

  read<T>(path: string, scope: string, empty: T): T {
    let sealed: Buffer
    try {
      sealed = readFileSync(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty
      throw error
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key(), sealed.subarray(0, 12))
    decipher.setAAD(Buffer.from(scope))
    decipher.setAuthTag(sealed.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8')) as T
  }

  write(path: string, scope: string, value: unknown): void {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv)
    cipher.setAAD(Buffer.from(scope))
    const bytes = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const temp = path + '.' + randomUUID()
    try {
      writeFileSync(temp, Buffer.concat([iv, cipher.getAuthTag(), bytes]), { mode: 0o600, flag: 'wx' })
      renameSync(temp, path)
    } finally {
      rmSync(temp, { force: true })
    }
  }
}

export class BotConnectorStore {
  private readonly encrypted: EncryptedStateStore

  constructor(private readonly root: string) {
    this.encrypted = new EncryptedStateStore(join(dirname(root), 'bot-connectors.key'))
  }

  private path(agentId: string) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(agentId)) throw new Error('Invalid Bot agent ID')
    return join(this.root, agentId, 'bot-connectors.enc')
  }

  read(agentId: string): ConnectorSettings {
    return this.encrypted.read(this.path(agentId), agentId, { mcp: [], channels: [] })
  }

  update(agentId: string, change: (settings: ConnectorSettings) => void): ConnectorSettings {
    const settings = this.read(agentId)
    change(settings)
    this.encrypted.write(this.path(agentId), agentId, settings)
    return settings
  }
}
