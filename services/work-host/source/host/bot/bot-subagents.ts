import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { BotRuntimeBinding } from './bot-runtime-store.ts'
import { PiWorkerClient, readJsonLines } from './pi-worker-client.ts'
import { record } from './bot-connector-store.ts'

const botIdPattern = /^[a-zA-Z0-9_-]{1,128}$/
const subagentIdPattern = /^bot-subagent-[0-9a-f-]{36}$/
const maxRunning = 3
const maxQueued = 24
const maxHistory = 50

type Status = 'queued' | 'running' | 'done' | 'error' | 'aborted'
type Step = { kind: 'tool-call'; id: string; name: 'list_workspace' | 'read_workspace_text'; status: 'pending' | 'done' | 'failed' }
type Task = {
  subagentId: string
  title: string
  status: Status
  createdAtMs: number
  startedAtMs?: number
  finishedAtMs?: number
  result?: string
  operation?: string
  steps: Step[]
}

type LocalTask = {
  task: string
  controller: AbortController
  completion: Promise<void>
  settled: () => void
}

export class BotSubagents {
  private readonly local = new Map<string, Map<string, LocalTask>>()

  constructor(
    private readonly rootDir: string,
    private readonly readBinding: (agentId: string) => BotRuntimeBinding | null,
    private readonly notify: (agentId: string) => void,
  ) {}

  private path(agentId: string) {
    if (!botIdPattern.test(agentId)) throw new Error('Invalid Bot identity')
    return join(this.rootDir, agentId, 'subagent-tasks.json')
  }

  private read(agentId: string): Task[] {
    if (!botIdPattern.test(agentId)) return []
    const path = this.path(agentId)
    let value: unknown
    try {
      value = JSON.parse(readFileSync(path, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    if (!Array.isArray(value)) throw new Error('Invalid saved subagent tasks')
    const items = value as Task[]
    const local = this.local.get(agentId)
    const interrupted = items.some(task => (task.status === 'queued' || task.status === 'running') && !local?.has(task.subagentId))
    if (!interrupted) return items
    const now = Date.now()
    const next = items.map<Task>(task => (task.status === 'queued' || task.status === 'running') && !local?.has(task.subagentId)
      ? { ...task, status: 'aborted', finishedAtMs: now } : task)
    this.write(agentId, next)
    return next
  }

  private write(agentId: string, tasks: Task[]) {
    const active = tasks.filter(task => task.status === 'queued' || task.status === 'running')
    const history = tasks.filter(task => task.status !== 'queued' && task.status !== 'running')
      .sort((left, right) => (left.finishedAtMs ?? left.createdAtMs) - (right.finishedAtMs ?? right.createdAtMs)).slice(-maxHistory)
    const path = this.path(agentId)
    const temporary = path + '.' + randomUUID() + '.tmp'
    writeFileSync(temporary, JSON.stringify([...history, ...active]), { mode: 0o600 })
    renameSync(temporary, path)
  }

  private update(agentId: string, id: string, update: (task: Task) => Task) {
    const tasks = this.read(agentId)
    const index = tasks.findIndex(task => task.subagentId === id)
    if (index < 0) return
    tasks[index] = update(tasks[index]!)
    this.write(agentId, tasks)
    this.notify(agentId)
  }

  private summary(task: Task) {
    return {
      subagentId: task.subagentId,
      subagentType: 'workspace',
      title: task.title,
      status: task.status,
      startedAtMs: task.startedAtMs ?? task.createdAtMs,
      finishedAtMs: task.finishedAtMs,
    }
  }

  list(agentId: string) {
    return this.read(agentId).map(task => this.summary(task))
  }

  outline(agentId: string, id: string) {
    if (!subagentIdPattern.test(id)) return undefined
    const task = this.read(agentId).find(task => task.subagentId === id)
    if (!task) return undefined
    return [...task.steps, ...(task.status === 'done' && task.result ? [{ kind: 'subagent-result', text: task.result }] : [])]
  }

  private pump(agentId: string) {
    const entries = this.read(agentId)
    let capacity = maxRunning - entries.filter(task => task.status === 'running').length
    const local = this.local.get(agentId)
    for (const task of entries) {
      if (capacity <= 0) break
      const work = local?.get(task.subagentId)
      if (task.status !== 'queued' || !work) continue
      this.update(agentId, task.subagentId, current => ({ ...current, status: 'running', startedAtMs: Date.now() }))
      capacity -= 1
      void this.run(agentId, task.subagentId, work)
    }
  }

  private async run(agentId: string, id: string, work: LocalTask) {
    const signal = AbortSignal.any([work.controller.signal, AbortSignal.timeout(180_000)])
    let result: string | undefined
    try {
      const binding = this.readBinding(agentId)
      if (!binding) throw new Error('Bot worker unavailable')
      const response = await new PiWorkerClient(binding).runSubagent(work.task, signal)
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        throw new Error('The worker did not accept the task')
      }
      for await (const event of readJsonLines(response.body)) {
        if (event.type === 'failed') {
          result = undefined
          break
        }
        if (event.type === 'result' && typeof event.text === 'string') {
          result = event.text.trim().slice(0, 12_000) || undefined
        } else if (event.type === 'step' && typeof event.id === 'string' && event.id.length <= 200 &&
          (event.name === 'list_workspace' || event.name === 'read_workspace_text') &&
          (event.status === 'pending' || event.status === 'done' || event.status === 'failed')) {
          const step: Step = { kind: 'tool-call', id: event.id, name: event.name, status: event.status }
          this.update(agentId, id, task => {
            const index = task.steps.findIndex(previous => previous.id === step.id)
            const steps = [...task.steps]
            if (index < 0) steps.push(step)
            else steps[index] = step
            return { ...task, steps: steps.slice(-24) }
          })
        }
      }
    } catch {
      result = undefined
    } finally {
      try {
        const status = work.controller.signal.aborted ? 'aborted' : result && !signal.aborted ? 'done' : 'error'
        this.update(agentId, id, task => ({
          ...task, status, finishedAtMs: Date.now(),
          ...(status === 'done' && result ? { result } : {}),
        }))
      } catch {
        // A subsequent read marks unfinished disk records interrupted.
      } finally {
        this.local.get(agentId)?.delete(id)
        if (!this.local.get(agentId)?.size) this.local.delete(agentId)
        work.settled()
        try { this.pump(agentId) } catch { /* Failed storage leaves tasks recoverable on a later read. */ }
      }
    }
  }

  async handle(agentId: string, params: unknown, signal?: AbortSignal, callId?: string): Promise<Record<string, unknown>> {
    const { action, taskId, title, task: prompt } = record(params)
    if (action === 'list') return { tasks: this.list(agentId) }
    if (action === 'start') {
      if (!this.readBinding(agentId)) return { status: 'unavailable' }
      if (typeof title !== 'string' || !title.trim() || title.length > 120 ||
        typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12_000) return { status: 'invalid' }
      const entries = this.read(agentId)
      const operation = callId ? createHash('sha256').update(callId).digest('hex') : undefined
      const previous = operation ? entries.find(task => task.operation === operation) : undefined
      if (previous) return { ...this.summary(previous), taskId: previous.subagentId }
      if (entries.filter(task => task.status === 'queued').length >= maxQueued) return { status: 'busy' }
      const id = 'bot-subagent-' + randomUUID()
      const queued: Task = { subagentId: id, title: title.trim().replace(/\s+/g, ' '), status: 'queued', createdAtMs: Date.now(), steps: [],
        ...(operation ? { operation } : {}) }
      let settled!: () => void
      const completion = new Promise<void>(resolve => { settled = resolve })
      const local = this.local.get(agentId) ?? new Map<string, LocalTask>()
      this.write(agentId, [...entries, queued])
      local.set(id, { task: prompt.trim(), controller: new AbortController(), completion, settled })
      this.local.set(agentId, local)
      this.notify(agentId)
      this.pump(agentId)
      const started = this.read(agentId).find(task => task.subagentId === id) ?? queued
      return { ...this.summary(started), taskId: id }
    }
    if (typeof taskId !== 'string' || !subagentIdPattern.test(taskId)) return { status: 'invalid' }
    let task = this.read(agentId).find(task => task.subagentId === taskId)
    if (!task) return { status: 'missing' }
    const work = this.local.get(agentId)?.get(taskId)
    if (action === 'cancel') {
      if (task.status === 'queued' && work) {
        this.update(agentId, taskId, current => ({ ...current, status: 'aborted', finishedAtMs: Date.now() }))
        this.local.get(agentId)?.delete(taskId)
        work.settled()
      } else if (task.status === 'running') work?.controller.abort()
      task = this.read(agentId).find(item => item.subagentId === taskId) ?? task
    } else if (action === 'wait' && work) {
      const lifetime = new AbortController()
      const pollSignal = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
      try {
        await Promise.race([work.completion, delay(12_000, undefined, { ref: false, signal: pollSignal })])
      } finally {
        lifetime.abort()
      }
      task = this.read(agentId).find(item => item.subagentId === taskId) ?? task
    } else if (action !== 'check' && action !== 'wait') {
      return { status: 'invalid' }
    }
    return { ...this.summary(task), taskId, ...(task.status === 'done' && task.result ? { result: task.result } : {}) }
  }

  async cancelAll(agentId: string) {
    const active = this.list(agentId).filter(task => task.status === 'queued' || task.status === 'running')
      .sort((left, right) => left.status.localeCompare(right.status))
    for (const task of active) await this.handle(agentId, { action: 'cancel', taskId: task.subagentId })
  }
}
