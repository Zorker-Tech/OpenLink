import 'server-only'
import { parseBotSnapshotResult, type BotSnapshotMetadataAction, type BotSnapshotMutation, type BotSnapshotResult } from '../services/work-host/source/shared/bot-snapshots.ts'
import type { BotAttachmentUpload } from '@/lib/bot-attachments'
import type { VaultLogin } from '@/lib/account-vault'
import type { BotConnectorSettings } from '@/lib/bot-connectors'
import type { BotHistoryHit } from '../services/work-host/source/host/bot/bot-history-search.ts'
import type { BotRuntimeSkillsResult, BotWorkflowAction, BotWorkflowResult } from '../services/work-host/source/shared/bot-workflows.ts'
import type { WorkspaceSkillAction, WorkspaceSkillResult } from '../services/work-host/source/shared/workspace-skills.ts'

export class WorkHostError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly command: string,
  ) {
    super(message)
    this.name = 'WorkHostError'
  }
}

/**
 * Work-host stores each agent in its own SQLite database. A lost or partially
 * restored Work-host data root is recoverable because the OpenLink projection
 * row and the durable Code-mode event log still describe the Bot. Callers use
 * this predicate to recreate the Work-host agent instead of treating a missing
 * local store as an unrecoverable application error.
 */
export function isMissingWorkHostAgentError(error: unknown): boolean {
  return error instanceof WorkHostError
    && (error.status === 404 || /agent\s+[^\s]+\s+does not exist|agent missing|not found/i.test(error.message))
}

export interface WorkHostConfig {
  baseUrl: string
  apiToken: string
}

export interface WorkHostAgent {
  id: string
  name: string
  description: string
  title?: string
  avatarShape?: string | null
  avatarColor?: string | null
  avatarVersion?: string | null
  createdAt?: number
  updatedAt?: number
  lastEntry?: unknown
  lastMessagePreview?: string | null
  lastActivityAt?: number
  unreadCount?: number
  hasUnread?: boolean
}

export async function listWorkHostBotActivity(signal?: AbortSignal): Promise<WorkHostAgent[]> {
  return request('listAgents', {}, { timeoutMs: 6_000, signal })
}

export interface WorkHostCreateAgentResult {
  agent: WorkHostAgent
  transcript: unknown[]
}

export interface WorkHostGroupCreateResult extends WorkHostCreateAgentResult {
  agent: WorkHostAgent & { isGroup?: boolean; memberIds?: string[] }
}

export interface WorkHostAvatar {
  bytes: Uint8Array
  contentType: string
  etag: string | null
}

export interface WorkHostAutomationRun {
  id: string
  trigger: 'schedule' | 'manual' | 'event'
  startedAt: number
  finishedAt: number | null
  status: 'running' | 'ok' | 'error'
  detail?: string
  event?: string
  coalescedRunIds?: string[]
}

export interface WorkHostAutomation {
  id: string
  name: string
  prompt: string
  trigger?: {
    type: 'cron'
    schedule: string
  }
  schedule: string
  triggerDescription: string
  isEnabled: boolean
  createdAt: number
  lastRunAt: number | null
  nextRunAt: number | null
  runs: WorkHostAutomationRun[]
  filePath: string
}

export interface WorkHostAutomationSpec {
  name: string
  prompt: string
  trigger: {
    type: 'cron'
    schedule: string
  }
  isEnabled?: boolean
}

export function workHostConfig(): WorkHostConfig | null {
  const baseUrl = process.env.OPENLINK_WORK_HOST_URL?.replace(/\/+$/, '')
  const apiToken = process.env.OPENLINK_WORK_HOST_API_TOKEN
  return baseUrl && apiToken ? { baseUrl, apiToken } : null
}

export function isWorkHostConfigured(): boolean {
  return workHostConfig() !== null
}

export function configureBotConnectors(input: Record<string, unknown>) {
  return request<{ settings?: BotConnectorSettings; checked?: boolean; error?: string }>('configureBotConnectors', input, { timeoutMs: 20_000 })
}

export function configureBotWorkflows(agentId: string, input: BotWorkflowAction, library: 'skills' | 'workflows' = 'workflows') {
  return request<BotWorkflowResult>('configureBotWorkflows', { agentId, input, library })
}

export function getBotRuntimeSkills(agentId: string, signal: AbortSignal) {
  return request<BotRuntimeSkillsResult>('getBotRuntimeSkills', { agentId }, { timeoutMs: 10_000, signal })
}

export function configureWorkspaceSkills(actor: { agentId: string; workspaceId: string; userId: string; botName: string }, input: WorkspaceSkillAction, signal: AbortSignal) {
  return request<WorkspaceSkillResult>('configureWorkspaceSkills', { ...actor, input }, { timeoutMs: 10_000, signal })
}

export function configureAccountVault(userId: string, input: Record<string, unknown>) {
  return request<{ logins?: VaultLogin[]; error?: string }>('configureAccountVault', { ...input, userId }, { timeoutMs: 10_000 })
}

export function submitBotVaultLogin(input: {
  agentId: string; botId: string; userId: string; workspaceId: string; id: string; username: string; password: string
}) {
  return request<{ outcome: 'saved' | 'invalid' | 'unavailable' | 'busy' | 'closed'; resumed?: boolean }>(
    'submitBotVaultLogin', input, { timeoutMs: 25_000 },
  )
}

export function receiveBotConnectorEvent(input: Record<string, unknown>) {
  return request<{ outcome: 'accepted' | 'ignored' | 'challenge' | 'unauthorized' | 'unavailable'; challenge?: string }>(
    'receiveBotConnectorEvent', input, { timeoutMs: 12_000 },
  )
}

function requiredConfig(): WorkHostConfig {
  const config = workHostConfig()
  if (!config) throw new WorkHostError('Work Host is not configured', 503, 'config')
  return config
}

async function request<T>(
  command: string,
  body?: unknown,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const config = requiredConfig()
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 30_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  let response: Response
  try {
    response = await fetch(`${config.baseUrl}/api/${command}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body ?? {}),
      cache: 'no-store',
      signal,
    })
  } catch (error) {
    throw new WorkHostError(
      error instanceof Error ? error.message : 'Work Host request failed',
      503,
      command,
    )
  }
  const payload = await response.json().catch(() => null) as unknown
  if (!response.ok) {
    const detail = payload && typeof payload === 'object' && 'error' in payload
      ? String((payload as { error?: unknown }).error ?? '')
      : ''
    throw new WorkHostError(detail || `Work Host rejected ${command}`, response.status, command)
  }
  return payload as T
}

export async function createBotAgent(input: {
  name: string
  description: string
  avatarShape: string
  avatarColor: string
  introduction?: boolean
  origin?: 'user' | 'agent'
}): Promise<WorkHostCreateAgentResult> {
  return await request<WorkHostCreateAgentResult>('createBackgroundAgent', {
    name: input.name,
    description: input.description,
    avatarShape: input.avatarShape,
    avatarColor: input.avatarColor,
    origin: input.origin ?? 'user',
    isIntroductionSuppressed: input.introduction !== true,
  }, { timeoutMs: 60_000 })
}

export async function kickstartBotAgent(agentId: string): Promise<void> {
  await request('kickstartAgent', { id: agentId }, { timeoutMs: 10_000 })
}

export async function createBotGroup(input: {
  name: string
  description: string
  memberAgentIds: readonly string[]
  externalId?: string
}): Promise<WorkHostGroupCreateResult> {
  return await request<WorkHostGroupCreateResult>('createGroup', {
    name: input.name,
    description: input.description,
    memberAgentIds: [...input.memberAgentIds],
    ...(input.externalId ? { externalId: input.externalId } : {}),
  }, { timeoutMs: 60_000 })
}

export async function setBotGroupMembers(
  groupAgentId: string,
  memberAgentIds: readonly string[],
): Promise<(WorkHostAgent & { isGroup?: boolean; memberIds?: string[] }) | null> {
  return await request('setGroupMembers', {
    id: groupAgentId,
    memberAgentIds: [...memberAgentIds],
  }, { timeoutMs: 30_000 })
}

export async function updateBotAgent(input: {
  id: string
  name: string
  description: string
  instructions?: string
  avatarShape?: string
  avatarColor?: string
}): Promise<WorkHostAgent | null> {
  return await request<WorkHostAgent | null>('updateAgent', {
    id: input.id,
    profile: {
      name: input.name,
      description: input.description,
      ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
      ...(input.avatarShape === undefined ? {} : { avatarShape: input.avatarShape }),
      ...(input.avatarColor === undefined ? {} : { avatarColor: input.avatarColor }),
    },
  })
}

export async function setBotAgentAvatar(agentId: string, pngBase64: string | null): Promise<void> {
  await request('setAgentAvatarBytes', {
    id: agentId,
    pngBase64,
  }, { timeoutMs: 30_000 })
}

export async function getBotAgentTranscript(agentId: string): Promise<Record<string, unknown>[]> {
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await request<unknown>('getAgentTranscript', { id: agentId }, { timeoutMs: 20_000 })
      return Array.isArray(result)
        ? result.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry))
        : []
    } catch (error) {
      lastError = error
      if (attempt > 0 || !(error instanceof WorkHostError) || error.status < 500) break
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  }
  throw lastError
}

export async function getBotAgentTranscriptTail(agentId: string): Promise<Record<string, unknown>[]> {
  const result = await request<{ entries: Record<string, unknown>[] }>(
    'getAgentTranscriptTail', { id: agentId, limit: 120 }, { timeoutMs: 6_000 },
  )
  return Array.isArray(result?.entries) ? result.entries : []
}

export interface WorkHostMemory {
  id: string
  content: string
  createdAt: number
  kind: 'profile' | 'log'
}

export async function getBotAgentMemories(agentId: string): Promise<WorkHostMemory[]> {
  const result = await request<unknown>('getAgentMemories', { id: agentId }, { timeoutMs: 20_000 })
  return Array.isArray(result)
    ? result.flatMap((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
        const record = entry as Record<string, unknown>
        const id = typeof record.id === 'string' ? record.id : ''
        const content = typeof record.content === 'string' ? record.content : ''
        if (!id || !content) return []
        return [{
          id,
          content,
          createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0,
          kind: record.kind === 'profile' ? 'profile' as const : 'log' as const,
        }]
      })
    : []
}

export async function deleteBotAgentMemory(agentId: string, memoryId: string): Promise<void> {
  await request('deleteAgentMemory', { id: agentId, memoryId }, { timeoutMs: 20_000 })
}

export async function importBotProfileMemories(agentId: string, facts: readonly string[]): Promise<{ added: number; duplicates: number }> {
  return request('importAgentProfileMemories', { id: agentId, facts }, { timeoutMs: 20_000 })
}

export async function clearBotAgentMemories(agentId: string): Promise<void> {
  await request('clearAgentMemories', { id: agentId }, { timeoutMs: 20_000 })
}

export async function getBotAgentAutomations(agentId: string, signal?: AbortSignal): Promise<WorkHostAutomation[]> {
  const result = await request<unknown>('getAgentAutomations', { id: agentId }, { timeoutMs: 20_000, signal })
  return Array.isArray(result)
    ? result.filter((entry): entry is WorkHostAutomation => Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry))
    : []
}

export function getBotAsyncTasks(agentId: string, signal?: AbortSignal) {
  return request<unknown>('getAsyncTasks', { id: agentId }, { timeoutMs: 20_000, signal })
}

export function getBotSubagents(agentId: string, signal?: AbortSignal) {
  return request<{ subagentId?: string }[]>('getSubagents', { id: agentId }, { timeoutMs: 20_000, signal })
}

export function getBotSubagentOutline(parentAgentId: string, subagentId: string, signal?: AbortSignal) {
  return request<unknown>('getConversationOutline', { parentAgentId, id: subagentId }, { timeoutMs: 20_000, signal })
}

export async function createBotAgentAutomation(
  agentId: string,
  spec: WorkHostAutomationSpec,
): Promise<WorkHostAutomation[]> {
  return await request<WorkHostAutomation[]>('createAgentAutomation', { id: agentId, spec }, { timeoutMs: 30_000 })
}

export async function updateBotAgentAutomation(
  agentId: string,
  automationId: string,
  spec: WorkHostAutomationSpec,
): Promise<WorkHostAutomation[]> {
  return await request<WorkHostAutomation[]>('updateAgentAutomation', {
    id: agentId,
    automationId,
    spec,
  }, { timeoutMs: 30_000 })
}

export async function setBotAgentAutomationEnabled(
  agentId: string,
  automationId: string,
  isEnabled: boolean,
): Promise<WorkHostAutomation[]> {
  return await request<WorkHostAutomation[]>('setAgentAutomationEnabled', {
    id: agentId,
    automationId,
    isEnabled,
  }, { timeoutMs: 30_000 })
}

export async function deleteBotAgentAutomation(
  agentId: string,
  automationId: string,
): Promise<WorkHostAutomation[]> {
  return await request<WorkHostAutomation[]>('deleteAgentAutomation', {
    id: agentId,
    automationId,
  }, { timeoutMs: 30_000 })
}

export async function runBotAgentAutomationNow(
  agentId: string,
  automationId: string,
): Promise<void> {
  await request('runAgentAutomationNow', { id: agentId, automationId }, { timeoutMs: 120_000 })
}

export interface WorkHostInspirationCadence {
  meanIntervalMs: number
  minIntervalMs: number
  maxIntervalMs: number
  burstChance: number
}

export interface WorkHostInspirationConfig {
  cadence: WorkHostInspirationCadence
  lenses: string[]
  topics: string[]
}

export interface WorkHostInspirationRecord {
  id: string
  createdAt: number
  trigger: 'stochastic' | 'manual' | 'nomination' | 'event' | 'follow-up'
  lens: string
  candidate: {
    title: string
    whyNow: string
    firstAction: string
    expectedValue: number
    estimatedCost: number
    novelty: number
    lens: string
  } | null
  decision: 'woke' | 'skipped' | 'duplicate' | 'budget' | 'quiet' | 'cap' | 'unavailable' | 'error'
  detail?: string
  outcome?: 'acted' | 'silent' | 'failed'
  messageCount: number
  costUsd: number
  tokens: number
  feedback?: 'useful' | 'not-useful' | 'dismissed'
}

export interface WorkHostInspirationState {
  version: number
  agentId: string
  config: WorkHostInspirationConfig
  nextFireAt: number | null
  lastFiredAt: number | null
  ledger: WorkHostInspirationRecord[]
  nominations: Array<{ id: string; fromAgentId: string; task: string; createdAt: number }>
  feedback: { useful: number; notUseful: number; dismissed: number }
  usage: { dayKey: string; usd: number; tokens: number; runs: number }
}

export async function getBotInspiration(agentId: string, signal?: AbortSignal): Promise<WorkHostInspirationState | null> {
  const result = await request<WorkHostInspirationState | null>('getInspirationState', { id: agentId }, { timeoutMs: 20_000, signal })
  return result && typeof result === 'object' ? result : null
}

export async function setBotInspiration(
  agentId: string,
  config: Partial<WorkHostInspirationConfig>,
): Promise<WorkHostInspirationState | null> {
  const result = await request<WorkHostInspirationState | null>('setInspirationConfig', { id: agentId, config }, { timeoutMs: 20_000 })
  return result && typeof result === 'object' ? result : null
}

export async function runBotInspirationNow(agentId: string): Promise<{
  decision?: string
  detail?: string
  outcome?: string
  recordId?: string
} | null> {
  const result = await request<Record<string, unknown> | null>('runInspirationNow', { id: agentId }, { timeoutMs: 180_000 })
  return result && typeof result === 'object' ? result as { decision?: string; detail?: string; outcome?: string; recordId?: string } : null
}

export async function recordBotInspirationFeedback(
  agentId: string,
  recordId: string,
  feedback: 'useful' | 'not-useful' | 'dismissed',
): Promise<WorkHostInspirationState | null> {
  const result = await request<WorkHostInspirationState | null>('recordInspirationFeedback', { id: agentId, recordId, feedback }, { timeoutMs: 20_000 })
  return result && typeof result === 'object' ? result : null
}

export async function nominateBotInspiration(
  fromAgentId: string,
  targetAgentId: string,
  task: string,
): Promise<{ ok: boolean; reason?: string }> {
  return await request<{ ok: boolean; reason?: string }>('nominateInspiration', { fromAgentId, targetAgentId, task }, { timeoutMs: 20_000 })
}

export async function appendBotAgentTranscriptEntries(
  agentId: string,
  entries: readonly Record<string, unknown>[],
): Promise<number> {
  if (!entries.length) return 0
  const result = await request<{ appended?: unknown }>('appendAgentTranscriptEntries', {
    agentId,
    entries,
  }, { timeoutMs: 20_000 })
  return typeof result.appended === 'number' ? result.appended : 0
}

export function botVoiceCall(input: Record<string, unknown>) {
  return request<{ status: string; answer?: string }>('botVoiceCall', input, { timeoutMs: 40_000 })
}

export function botMeeting(input: Record<string, unknown>) {
  return request<{ status: string }>('botMeeting', input, { timeoutMs: 35_000 })
}

export function searchBotHistory(agentIds: string[], query: string, signal?: AbortSignal) {
  return request<BotHistoryHit[]>('searchBotHistory', { agentIds, query }, { timeoutMs: 10_000, signal })
}

export async function replaceBotAgentTranscriptEntries(
  agentId: string,
  entries: readonly Record<string, unknown>[],
): Promise<number> {
  const result = await request<{ replaced?: unknown }>('replaceAgentTranscriptEntries', {
    agentId,
    entries,
  }, { timeoutMs: 30_000 })
  return typeof result.replaced === 'number' ? result.replaced : entries.length
}

export async function deleteBotAgent(agentId: string): Promise<void> {
  await request('deleteAgent', { id: agentId }, { timeoutMs: 30_000 })
}

export interface WorkHostRuntimeConfiguration {
  providerId: string
  modelId: string
  apiKey: string
  baseUrl: string
  revision: string
}

export interface WorkHostBotBox {
  boxKey: string
  sandboxId: string | null
  desktopUrl: string
  vncUrl: string
  snapshotResult?: BotSnapshotResult
}

export interface WorkHostBotBoxStatus {
  state: 'absent' | 'running'
  boxKey?: string
  sandboxId?: string | null
  desktopUrl?: string
  vncUrl?: string
}

/**
 * Ensure the Bot's one OpenSandbox inside the Project VM. The Work-host owns
 * the binding and keeps the worker credentials; only the desktop URL comes
 * back to the BFF.
 */
export async function ensureBotBox(input: {
  agentId: string
  botId: string
  projectId: string
  userId: string
  workspaceId: string
  runtimeConfiguration: WorkHostRuntimeConfiguration
  snapshot?: BotSnapshotMutation
}, restart = false): Promise<WorkHostBotBox> {
  // A cold Project VM may have to boot before the Bot worker is ready. The
  // substrate ensure is bounded but deliberately longer than a warm chat
  // lease; the route's maxDuration leaves room for the full provisioning.
  const command = restart ? 'restartBotBox' : 'ensureBotBox'
  const result = await request<WorkHostBotBox>(command, input, { timeoutMs: 1_200_000 })
  if (typeof result?.desktopUrl !== 'string' || typeof result?.boxKey !== 'string') {
    throw new WorkHostError('Work Host returned an incomplete Bot box', 502, command)
  }
  return result
}

export async function getBotSnapshotMetadata(input: {
  agentId: string; botId: string; projectId: string; userId: string; workspaceId: string; snapshot: BotSnapshotMetadataAction
}): Promise<BotSnapshotResult> {
  return parseBotSnapshotResult(await request('manageBotSnapshotMetadata', input, { timeoutMs: 125_000 }))
}

export async function getBotBoxStatus(agentId: string): Promise<WorkHostBotBoxStatus> {
  const result = await request<WorkHostBotBoxStatus>('getBotBoxStatus', { agentId }, { timeoutMs: 20_000 })
  return result?.state === 'running' ? result : { state: 'absent' }
}

export async function releaseBotBox(agentId: string): Promise<void> {
  await request('releaseBotBox', { agentId }, { timeoutMs: 30_000 })
}

export async function respondBotExtensionUi(input: {
  agentId: string
  id: string
  group?: true
  confirmed?: boolean
  value?: string
  cancelled?: true
  computerHandoff?: true
}): Promise<void> {
  await request('respondBotExtensionUi', input, { timeoutMs: 15_000 })
}

/**
 * Toggle one emoji reaction on a durable Bot transcript entry. Work-host owns
 * the toggle: sending the same emoji twice removes it, and the host resumes the
 * Bot only when the reaction was newly added to a Bot message.
 */
export async function reactBotMessage(input: {
  agentId: string
  entryId: string
  emoji: string
}): Promise<void> {
  await request('reactToMessage', input, { timeoutMs: 15_000 })
}

/**
 * Accept a Bot turn and stream its Work-host frames. The response is NDJSON;
 * the caller owns the reader. A client disconnect stops the projection, not
 * the durable turn.
 */
export async function sendBotPromptStream(input: {
  agentId: string
  prompt: string
  clientNonce?: string
  replyToId?: string
}): Promise<Response> {
  const config = requiredConfig()
  let response: Response
  try {
    response = await fetch(`${config.baseUrl}/api/bot/sendPrompt`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson',
      },
      body: JSON.stringify(input),
      cache: 'no-store',
    })
  } catch (error) {
    throw new WorkHostError(
      error instanceof Error ? error.message : 'Work Host Bot prompt failed',
      503,
      'sendBotPrompt',
    )
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as unknown
    const detail = payload && typeof payload === 'object' && 'error' in payload
      ? String((payload as { error?: unknown }).error ?? '')
      : ''
    await response.body?.cancel().catch(() => undefined)
    throw new WorkHostError(detail || `Work Host rejected sendBotPrompt`, response.status, 'sendBotPrompt')
  }
  return response
}

export async function acceptBotPrompt(input: {
  agentId: string
  prompt: string
  clientNonce: string
  replyToId?: string
  attachmentUploads?: BotAttachmentUpload[]
  teachWorkflow?: boolean
}): Promise<{ accepted: true; entryId: string }> {
  let failure: WorkHostError | undefined
  try {
    const result = await request<{ accepted?: boolean; entryId?: string }>(
      'sendPrompt', { ...input, acceptOnly: true, requireQuickBotReply: true }, { timeoutMs: 30_000 },
    )
    if (result?.accepted && typeof result.entryId === 'string') return { accepted: true, entryId: result.entryId }
  } catch (error) {
    if (!(error instanceof WorkHostError) || error.status < 500) throw error
    failure = error
  }
  // A host that closes the command late can still have a durable receipt.
  const status = await request<{
    outcome?: string
    record?: { agentId?: string; status?: string; echoEntryId?: string }
  }>('promptAcceptanceStatus', { accountSlot: 'host', clientNonce: input.clientNonce }, { timeoutMs: 5_000 })
  if (status?.outcome === 'found' && status.record?.agentId === input.agentId
      && status.record.status === 'accepted' && typeof status.record.echoEntryId === 'string') {
    return { accepted: true, entryId: status.record.echoEntryId }
  }
  throw failure ?? new WorkHostError('The send could not be confirmed', 503, 'sendPrompt')
}

export function readBotAttachment(agentId: string, entryId: string) {
  return request<{ filename: string; contentBase64: string; mediaType: string } | null>('readBotAttachment', { agentId, entryId }, { timeoutMs: 15_000 })
}

export async function getBotAgentAvatar(agentId: string, version?: string | null): Promise<WorkHostAvatar | null> {
  const config = requiredConfig()
  const url = new URL(`${config.baseUrl}/avatars/${encodeURIComponent(agentId)}`)
  if (version) url.searchParams.set('v', version)
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response: Response
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${config.apiToken}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      })
    } catch (error) {
      lastError = new WorkHostError(error instanceof Error ? error.message : 'Avatar request failed', 503, 'avatar')
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 150))
        continue
      }
      throw lastError
    }
    if (response.status === 404) {
      await response.body?.cancel()
      return null
    }
    if (!response.ok) {
      await response.body?.cancel()
      lastError = new WorkHostError(`Work Host avatar rejected (${response.status})`, response.status, 'avatar')
      if (attempt === 0 && response.status >= 500) {
        await new Promise((resolve) => setTimeout(resolve, 150))
        continue
      }
      throw lastError
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    return {
      bytes,
      contentType: response.headers.get('content-type') || 'image/png',
      etag: response.headers.get('etag'),
    }
  }
  throw lastError
}

export async function getWorkHostHealth(): Promise<{ ok: boolean; pid?: number } | null> {
  const config = workHostConfig()
  if (!config) return null
  try {
    const response = await fetch(`${config.baseUrl}/health`, {
      headers: { Authorization: `Bearer ${config.apiToken}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(2_000),
    })
    if (!response.ok) return { ok: false }
    const payload = await response.json().catch(() => null) as { ok?: unknown; pid?: unknown } | null
    return { ok: payload?.ok === true, ...(typeof payload?.pid === 'number' ? { pid: payload.pid } : {}) }
  } catch {
    return { ok: false }
  }
}
