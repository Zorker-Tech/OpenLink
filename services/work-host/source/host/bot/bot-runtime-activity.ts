import { BotSubstrateError } from './substrate-client.ts'

export class BotRuntimeActivity {
  private readonly activeOperations = new Map<string, number>()
  private readonly restarts = new Map<string, Promise<unknown>>()

  enter(agentId: string): () => void {
    if (this.restarts.has(agentId)) throw this.busy()
    this.activeOperations.set(agentId, (this.activeOperations.get(agentId) ?? 0) + 1)
    return () => {
      const remaining = (this.activeOperations.get(agentId) ?? 1) - 1
      if (remaining > 0) this.activeOperations.set(agentId, remaining)
      else this.activeOperations.delete(agentId)
    }
  }

  async use<T>(agentId: string, operation: () => Promise<T>): Promise<T> {
    const leave = this.enter(agentId)
    try { return await operation() } finally { leave() }
  }

  async restart<T>(agentId: string, operation: () => Promise<T>): Promise<T> {
    if (this.activeOperations.has(agentId) || this.restarts.has(agentId)) throw this.busy()
    const pending = Promise.resolve().then(operation)
    this.restarts.set(agentId, pending)
    try { return await pending } finally { this.restarts.delete(agentId) }
  }

  async waitForRestart(agentId: string): Promise<void> {
    await this.restarts.get(agentId)?.catch(() => undefined)
  }

  isRestarting(agentId: string): boolean {
    return this.restarts.has(agentId)
  }

  private busy() {
    return new BotSubstrateError('The Bot runtime is busy', 409, 'BOT_RUNTIME_BUSY', true)
  }
}
