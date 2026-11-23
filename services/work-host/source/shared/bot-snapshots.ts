export type BotSnapshotMutation = { action: 'create' } | { action: 'restore'; id: string }
export type BotSnapshotMetadataAction = { action: 'list' } | { action: 'delete'; id: string }
export type BotSnapshotAction = BotSnapshotMutation | BotSnapshotMetadataAction
export type BotSnapshot = { id: string; createdAt: number; bytes: number; beforeRestore: boolean }
export type BotSnapshotResult = { status: 'ok'; snapshots: BotSnapshot[] } | { status: 'invalid' | 'limit' | 'missing' | 'unavailable' }

function snapshotId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
}

export function parseBotSnapshotAction(value: unknown): BotSnapshotAction | null {
  if (!value || typeof value !== 'object') return null
  const { action, id } = value as Record<string, unknown>
  if (action === 'create' || action === 'list') return { action }
  return (action === 'restore' || action === 'delete') && snapshotId(id) ? { action, id } : null
}

export function parseBotSnapshotResult(value: unknown): BotSnapshotResult {
  if (!value || typeof value !== 'object') return { status: 'unavailable' }
  const { status, snapshots } = value as Record<string, unknown>
  if (status === 'invalid' || status === 'limit' || status === 'missing') return { status }
  if (status !== 'ok' || !Array.isArray(snapshots) || snapshots.length > 20) return { status: 'unavailable' }
  const entries: BotSnapshot[] = []
  const ids = new Set<string>()
  for (const entry of snapshots) {
    if (!entry || typeof entry !== 'object') return { status: 'unavailable' }
    const { id, createdAt, bytes, beforeRestore } = entry as Record<string, unknown>
    if (!snapshotId(id) || ids.has(id) || typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt < 0 ||
        createdAt > 8.64e15 || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 || typeof beforeRestore !== 'boolean') {
      return { status: 'unavailable' }
    }
    ids.add(id)
    entries.push({ id, createdAt, bytes, beforeRestore })
  }
  return { status: 'ok', snapshots: entries }
}
