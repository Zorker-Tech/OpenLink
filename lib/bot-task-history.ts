export type BotTaskKind = 'subagent' | 'command' | 'cloud-agent' | 'routine' | 'proactive'
export type BotTaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'skipped'

export interface BotTask {
  id: string
  kind: BotTaskKind
  status: BotTaskStatus
  title?: string
  startedAtMs?: number
  finishedAtMs?: number
  trigger?: 'schedule' | 'manual' | 'event'
  messageCount?: number
  subagentId?: string
}

export type BotTaskStep = { name: string; status: 'running' | 'completed' | 'failed' }
export type BotTaskDetails = { steps: BotTaskStep[]; result?: string }
export type BotTaskSource = 'async' | 'subagents' | 'routines' | 'proactive'
export type BotTaskSnapshot = { tasks: BotTask[]; unavailable: BotTaskSource[] }

const statusByName = new Map<string, BotTaskStatus>([
  ['queued', 'queued'], ['running', 'running'], ['done', 'completed'], ['completed', 'completed'],
  ['ok', 'completed'], ['error', 'failed'], ['failed', 'failed'], ['aborted', 'cancelled'], ['cancelled', 'cancelled'],
])

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function records(value: unknown) {
  return Array.isArray(value) ? value.map(object) : []
}

function label(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 180) || undefined
}

function id(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/.test(value) ? value : undefined
}

function timestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 8.64e15 ? value : undefined
}

export function projectBotTasks({ async, subagents, routines, proactive }: Partial<Record<BotTaskSource, unknown>>): BotTask[] {
  const merged = new Map<string, BotTask>()
  for (const task of records(async)) {
    const taskId = id(task.id)
    const kind = task.kind === 'shell' ? 'command' : task.kind === 'subagent' || task.kind === 'cloud-agent' ? task.kind : undefined
    const status = statusByName.get(String(task.status))
    if (!taskId || !kind || !status) continue
    const key = kind + ':' + taskId
    merged.set(key, { id: key, kind, status, title: kind === 'command' ? undefined : label(task.label), startedAtMs: timestamp(task.startedAtMs) })
  }
  for (const task of records(subagents)) {
    const subagentId = id(task.subagentId)
    const status = statusByName.get(String(task.status))
    if (!subagentId || !status) continue
    const key = 'subagent:' + subagentId
    const observed = merged.get(key)
    merged.set(key, {
      id: key, kind: 'subagent', status, subagentId, title: label(task.title) ?? observed?.title,
      startedAtMs: timestamp(task.startedAtMs) ?? observed?.startedAtMs,
      finishedAtMs: timestamp(task.finishedAtMs),
    })
  }
  for (const routine of records(routines)) {
    const routineId = id(routine.id)
    if (!routineId) continue
    for (const run of records(routine.runs)) {
      const runId = id(run.id)
      const status = statusByName.get(String(run.status))
      if (!runId || !status) continue
      const key = 'routine:' + routineId + ':' + runId
      const trigger = run.trigger === 'schedule' || run.trigger === 'manual' || run.trigger === 'event' ? run.trigger : undefined
      merged.set(key, {
        id: key, kind: 'routine', title: label(routine.name), status, trigger,
        startedAtMs: timestamp(run.startedAt), finishedAtMs: timestamp(run.finishedAt),
      })
    }
  }
  const state = object(proactive)
  const active = object(state.activeRun)
  const startedAtMs = timestamp(active.startedAtMs)
  if (startedAtMs) merged.set('proactive:running', { id: 'proactive:running', kind: 'proactive', status: 'running', startedAtMs })
  for (const nomination of records(state.nominations)) {
    const taskId = id(nomination.id)
    if (!taskId) continue
    const key = 'proactive:nomination:' + taskId
    merged.set(key, { id: key, kind: 'proactive', status: 'queued', title: label(nomination.task), startedAtMs: timestamp(nomination.createdAt) })
  }
  for (const run of records(state.ledger)) {
    const runId = id(run.id)
    if (!runId) continue
    const key = 'proactive:' + runId
    const status = run.outcome === 'failed' || run.decision === 'error' ? 'failed' :
      run.outcome === 'acted' || run.outcome === 'silent' || run.decision === 'woke' ? 'completed' : 'skipped'
    const messageCount = typeof run.messageCount === 'number' && Number.isSafeInteger(run.messageCount) && run.messageCount > 0 ? run.messageCount : undefined
    merged.set(key, {
      id: key, kind: 'proactive', status, title: label(object(run.candidate).title),
      finishedAtMs: timestamp(run.createdAt), messageCount,
    })
  }

  const rank = (task: BotTask) => task.status === 'running' ? 0 : task.status === 'queued' ? 1 : 2
  return [...merged.values()].sort((left, right) =>
    rank(left) - rank(right) ||
    (right.finishedAtMs ?? right.startedAtMs ?? 0) - (left.finishedAtMs ?? left.startedAtMs ?? 0) ||
    left.id.localeCompare(right.id),
  ).slice(0, 100)
}

export function projectBotTaskSteps(source: unknown): BotTaskStep[] {
  return records(source).flatMap<BotTaskStep>(item => {
    if (item.kind !== 'tool-call') return []
    // Outline names are protocol tool identifiers. Arguments and summaries may contain private data.
    const name = typeof item.name === 'string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(item.name) ? item.name : undefined
    const status = item.status === 'pending' ? 'running' : statusByName.get(String(item.status))
    return name && (status === 'running' || status === 'completed' || status === 'failed') ? [{ name, status }] : []
  }).slice(-24)
}

export function projectBotTaskDetails(source: unknown): BotTaskDetails {
  const result = records(source).find(item => item.kind === 'subagent-result')?.text
  return { steps: projectBotTaskSteps(source), ...(typeof result === 'string' ? { result: result.slice(0, 12_000) } : {}) }
}
