import { record } from './bot-connector-store.ts'
import type { BotRuntimeGateway } from './bot-runtime-gateway.ts'
import { respondBotWorkerExtensionUi } from './substrate-client.ts'

type TranscriptPorts = {
  read(agentId: string): Promise<unknown>
}

export function botVaultSubmission(runtime: BotRuntimeGateway | undefined, transcript: TranscriptPorts) {
  const inFlight = new Set<string>()

  return async (input: unknown) => {
    const args = record(input)
    const { agentId, botId, userId, workspaceId, id, username, password } = args
    if (typeof agentId !== 'string' || typeof botId !== 'string' || typeof userId !== 'string' || typeof workspaceId !== 'string'
      || typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(id)
      || typeof username !== 'string' || username.length > 256 || typeof password !== 'string' || !password.length || password.length > 4096) {
      return { outcome: 'invalid' }
    }
    const vault = runtime?.accountVault
    const binding = runtime?.readBinding(agentId)
    if (!vault || !binding || binding.botId !== botId || binding.userId !== userId || binding.workspaceId !== workspaceId) return { outcome: 'unavailable' }

    const key = vault.requestLoginId(botId, id)
    if (inFlight.has(key)) return { outcome: 'busy' }
    inFlight.add(key)
    try {
      const result = await transcript.read(agentId)
      if (!Array.isArray(result)) return { outcome: 'unavailable' }
      const entries = result.map(record)
      const question = entries.filter(entry => entry.kind === 'send-message' && entry.widgetSkipped !== true && entry.widgetDismissed !== true && entry.respondedValue == null)
        .map(entry => record(record(entry.message).widget))
        .find(widget => widget.kind === 'bot-question' && widget.method === 'vault-login' && widget.id === id)
      const resolved = entries.some(entry => {
        const event = record(entry.event)
        return entry.kind === 'event' && event.type === 'confirmation-resolved' && event.extensionUiId === id
      })
      const saved = vault.configure({ userId, action: 'list' }).logins?.some(login => login.id === key) === true
      if (resolved) return saved ? { outcome: 'saved', resumed: false } : { outcome: 'closed' }
      if (typeof question?.origin !== 'string' || typeof question.title !== 'string') return { outcome: 'closed' }

      let origin: URL
      try { origin = new URL(question.origin) } catch { return { outcome: 'invalid' } }
      if (origin.protocol !== 'https:' || origin.origin !== question.origin) return { outcome: 'invalid' }
      const stored = vault.configure({ userId, action: 'save', name: question.title, origin: origin.origin, username, password }, key)
      if (stored.error) return { outcome: 'invalid' }

      // Give the waiting turn a receipt. The credential is already durable if
      // the worker has closed, and never crosses the worker message boundary.
      const resumed = await respondBotWorkerExtensionUi(binding, { id, vaultSaved: true }).then(() => true, () => false)
      return { outcome: 'saved', resumed }
    } finally {
      inFlight.delete(key)
    }
  }
}
