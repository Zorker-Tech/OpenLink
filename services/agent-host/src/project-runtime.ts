import { access, chmod, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { createReadStream, createWriteStream, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { resolve as resolveGuestPath } from 'node:path/posix'
import { createHash, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { Buffer } from 'node:buffer'
import { createServer } from 'node:net'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { ConnectionConfig, Sandbox } from '@alibaba-group/opensandbox'
import { AgentHostError } from './errors.js'
import { retryQemuForward } from './qemu-port-forward.js'
import { BOT_PRIVATE_SNAPSHOT_SCRIPT, botSnapshotStore, type BotSnapshotAction } from './bot-private-snapshot.js'
import { createSessionStorageLayout } from './storage.js'
import { isProjectId, type ProjectVmDescriptor, type ProjectVmDiskMode, type ProjectVmManager, type ProjectVmMachineDriver, type ProjectVmCommandResult, type ProjectVmPortForward } from './project-vm.js'
import type { ProjectRuntimeStatusUpdate, ProjectRuntimeStatusWriter } from './project-runtime-status.js'
import { AGENT_TOOL_CLI } from './agent-tools.js'
import { createPreviewTargetId } from './preview-target-id.js'
import { isPreviewSourceRevision } from '@openlink/browser-protocol'

export interface ProjectRuntimeServicePorts {
  opensandbox: number
  browserHost: number
  /** Project-local code-server. It is published only to the VM loopback. */
  codeServer: number
  /** Project-local Supabase API gateway, published only to VM loopback. */
  supabaseGateway: number
  /** Project-local Supavisor session and transaction endpoints. */
  supabaseDatabase: number
  supabasePooler: number
  /**
   * Project-level native desktop (noVNC/websockify) published only to the
   * VM loopback. E1 reserves it for compatibility but uses the per-session
   * container desktop instead.
   */
  desktop: number
}

export interface ProjectSupabaseStudioProxyRequest {
  method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'
  /** Gateway-relative URL, including an optional query string. */
  path: string
  /** Allow-listed browser request headers. */
  headers?: Record<string, string>
  /** URL-safe base64 request body, capped by the VM controller. */
  bodyBase64?: string
}

export interface ProjectSupabaseStudioProxyResponse {
  status: number
  headers: Record<string, string>
  /** URL-safe base64 response body. No credential material is included. */
  bodyBase64: string
}

export type ProjectRuntimeArchitecture = 't1' | 'e1' | 't2'

/**
 * Bump whenever the resident Project runtime container configuration changes.
 * Reattach treats an older descriptor as stale so the provisioning path
 * rewrites the OpenSandbox config and reconciles its containers.
 */
const PROJECT_RUNTIME_CONFIG_REVISION = '2026-11-08-preview-worktree-code-server-v4'

/**
 * Hash the committed tree, tracked working-tree diff, and non-ignored
 * untracked files without sending source contents back through the runtime
 * control channel. Paths are always positional arguments, never shell source.
 */
export const PREVIEW_SOURCE_REVISION_SCRIPT = String.raw`
set -euo pipefail
export LC_ALL=C
workspace="$1"
head="$(git -C "$workspace" rev-parse --verify HEAD)"
tracked="$(git -C "$workspace" diff --binary HEAD -- | sha256sum | cut -d' ' -f1)"
untracked="$(git -C "$workspace" ls-files --others --exclude-standard -z \
  | sort -z \
  | xargs -0 -r -n 1 bash -c '
    workspace="$1"
    path="$2"
    object="$(git -C "$workspace" hash-object --no-filters -- "$path")"
    mode="$(stat -c "%a" -- "$workspace/$path")"
    printf "%s\0%s\0%s\0" "$path" "$mode" "$object"
  ' openlink-preview-source-revision "$workspace" \
  | sha256sum | cut -d' ' -f1)"
revision="$(printf "%s\0%s\0%s" "$head" "$tracked" "$untracked" | sha256sum | cut -d' ' -f1)"
printf 'git-sha256:%s\n' "$revision"
`

/** Select only known web-server entry points. The project script itself runs
 * inside an isolated, credential-free workload with egress disabled. */
export function previewRunCommand(manifest: {
  packageManager?: unknown
  scripts?: Record<string, unknown>
  dependencies?: Record<string, unknown>
  devDependencies?: Record<string, unknown>
} | null): { argv: string[]; script: 'dev' | 'start' } | null {
  if (!manifest?.scripts || typeof manifest.scripts !== 'object') return null
  const script = typeof manifest.scripts.dev === 'string' ? 'dev'
    : typeof manifest.scripts.start === 'string' ? 'start'
      : null
  if (!script) return null
  const dependencies = { ...manifest.dependencies, ...manifest.devDependencies }
  const framework = ['next', 'vite', 'astro', '@angular/cli', 'react-scripts']
    .find((name) => Object.hasOwn(dependencies, name))
  if (!framework) return null
  const packageManager = typeof manifest.packageManager === 'string' ? manifest.packageManager.split('@', 1)[0] : 'npm'
  if (!['npm', 'pnpm', 'yarn'].includes(packageManager)) return null
  const runner = packageManager === 'npm' ? ['npm', 'run'] : [packageManager, 'run']
  const args = framework === 'next'
    ? ['--hostname', '0.0.0.0', '--port', '4173']
    : framework === 'react-scripts'
      ? []
      : ['--host', '0.0.0.0', '--port', '4173']
  return { argv: [...runner, script, ...(args.length ? ['--', ...args] : [])], script }
}

/**
 * Resolve the architecture of a persisted runtime. Older descriptors predate
 * the explicit field: qemu-kvm belonged to T1 and podman-machine to E1. T2 also
 * uses qemu-kvm, so new descriptors always persist `architecture`.
 */
export function projectRuntimeArchitecture(backend: string, architecture?: unknown): ProjectRuntimeArchitecture {
  if (architecture === 't1' || architecture === 'e1' || architecture === 't2') return architecture
  return backend === 'podman-machine' ? 'e1' : 't1'
}

export interface ProjectRuntimeDescriptor extends ProjectVmDescriptor {
  status: 'ready'
  /** Release architecture that owns this durable Project VM. */
  architecture?: ProjectRuntimeArchitecture
  /** Revision of the resident runtime container configuration. */
  runtimeConfigRevision?: string
  /** Guest service ports reserved for this project for the lifetime of its VM. */
  servicePorts: ProjectRuntimeServicePorts
  opensandboxEndpoint: string
  opensandboxApiKey: string
  browserHostEndpoint: string
  browserApiToken: string
  browserTokenSecret: string
  /** Private Agent Host endpoint for the project's code-server workbench. */
  codeServerEndpoint: string
  /**
   * Project-level native desktop exposed through the Desktop Gateway. Present
   * only for T1 (Ubuntu Project VM + native desktop). E1 sessions return
   * their own per-session container desktop instead.
   */
  desktopEndpoint?: string
  sessionStorageRoot: string
  /** Verified official Ubuntu Desktop ISO staged inside this Project VM. */
  ubuntuDesktopIsoPath?: string
  agentWorkerImage: string
  /** Revision of the mutable worker image archive loaded into this Project VM. */
  agentWorkerRevision?: string
  agentRpcWorkerImage: string
  codeServerImage: string
  /** Safe application-backend connection material; no administrative keys. */
  supabase: {
    url: string
    publishableKey: string
    anonKey: string
    revision: string
  }
  /** Whether session sandboxes can use the OpenSandbox egress sidecar. */
  egressMode: 'sidecar' | 'disabled'
  /** Per-chat Git worktree projection. These fields are never persisted. */
  previewGitRef?: string
  previewGitMetadataPath?: string
  previewDependenciesPath?: string
}

export interface ProjectGitPreviewSessionBinding {
  ref: string
  workspacePath: string
  gitMetadataPath: string
  codeServerFolder: string
  dependenciesPath?: string
}

/**
 * Lifecycle of the Project-level native desktop. `suspended` means the
 * desktop cgroup is frozen: the VM, containers and agent work continue, while
 * the desktop's CPU time drops to zero and a resume costs a scheduler wake-up
 * rather than a GNOME boot.
 */
export type ProjectDesktopState = 'running' | 'suspended' | 'stopped' | 'failed' | 'unsupported'

export interface ProjectDesktopControlResult {
  suspended: boolean
  state: ProjectDesktopState
}

/** A verified HTTP service running inside one of a Project's session sandboxes. */
export interface ProjectPreviewTarget {
  id: string
  label: string
  source: 'sandbox' | 'worktree'
  sessionId?: string
  gitRef?: string
  targetRevision?: string
  url: string
  headers: Record<string, string>
  port: number
  sandboxId: string
  lastSeenAt: string
}

export interface ProjectGitVersion {
  ref: string
  shortRef: string
  message: string
  timestamp: string
  current: boolean
}

export type ProjectSupabaseManagementRequest = {
  operation: 'tables' | 'database' | 'query' | 'auth-users' | 'storage-buckets' | 'functions' | 'realtime' | 'services' | 'logs'
  query?: string
  service?: string
  /** Session-selected access mode (restricted | ask | open). Defaults to restricted. */
  mode?: 'restricted' | 'ask' | 'open'
}

export interface ProjectRuntimeServiceInput {
  projectId: string
  machineName: string
  workspacePath: string
  sessionStorageRoot: string
  /** Guest-side ISO path, if this runtime has staged the official image. */
  ubuntuDesktopIsoPath?: string
  /** Optional host-side source copied into this Project VM during provisioning. */
  ubuntuDesktopIsoSource?: string
  ports: ProjectRuntimeServicePorts
  opensandboxApiKey: string
  browserApiToken: string
  browserTokenSecret: string
  /** Parent origins accepted by Browser Host for iframe/inspector sockets. */
  browserAllowedOrigins: string
  opensandboxImage: string
  browserHostImage: string
  execdImage: string
  egressImage: string
  agentWorkerImage: string
  agentRpcWorkerImage: string
  codeServerImage: string
  imageArchives?: Record<string, string>
  /** Local development image revisions that must replace a same-tag image. */
  imageArchiveVersions?: Record<string, string>
}

export interface ProjectRuntimeServiceDriver {
  ensureServices(input: ProjectRuntimeServiceInput): Promise<void>
  stopServices(input: ProjectRuntimeServiceInput): Promise<void>
  removeServices(input: ProjectRuntimeServiceInput): Promise<void>
  readonly supportsEgress?: boolean
}

export interface PodmanProjectRuntimeServiceDriverOptions {
  /** Run the Project VM engine through its rootful system socket. */
  rootful?: boolean
  /** Container engine exposed by the execution target. VM mode uses Podman;
   * the host-isolated Container broker uses Docker. */
  engine?: 'podman' | 'docker'
  /** Socket mounted into the OpenSandbox control-plane container. */
  engineSocketPath?: string
  /**
   * Interface used when publishing project service ports inside the Project
   * VM. Both the E1 machine network and T1 QEMU user-mode hostfwd deliver
   * connections to the guest's interface address; AppleHV's SSH tunnel also
   * reaches a 0.0.0.0 listener through guest loopback. The host forwards stay
   * `127.0.0.1`-only, and neither VM has a bridged external interface.
   */
  publishAddress?: string
}

export interface ProjectRuntimeManagerOptions {
  stateRoot: string
  vmManager: ProjectVmManager
  machineDriver: ProjectVmMachineDriver
  serviceDriver: ProjectRuntimeServiceDriver
  /**
   * Release architecture of this Agent Host. T1 and T2 share the qemu-kvm
   * backend, so the backend alone cannot identify the owning runtime.
   */
  architecture?: ProjectRuntimeArchitecture
  opensandboxImage: string
  browserHostImage: string
  execdImage: string
  egressImage: string
  agentWorkerImage: string
  agentRpcWorkerImage?: string
  codeServerImage?: string
  ubuntuDesktopIsoSource?: string
  /**
   * Host path of the attested Project Supabase image seed. T1's immutable base
   * carries the images and runtime configuration but not the release
   * attestation; provisioning installs this file into the project state root
   * so the controller can verify its golden image before starting services.
   */
  projectSupabaseSeed?: string
  imageArchives?: Record<string, string>
  projectPortBase?: number
  /** Number of consecutive base ports the scheduler may scan. */
  projectPortRangeSize?: number
  opensandboxPortOffset?: number
  browserPortOffset?: number
  codeServerPortOffset?: number
  supabaseGatewayPortOffset?: number
  supabaseDatabasePortOffset?: number
  supabasePoolerPortOffset?: number
  /** Project-level native desktop port offset (T1). */
  desktopPortOffset?: number
  /**
   * Expose a project-level native desktop endpoint. T1 sets this; E1 leaves
   * it false and keeps the per-session container desktop.
   */
  projectDesktop?: boolean
  publicHost?: string
  browserAllowedOrigins?: string
  statusWriter?: ProjectRuntimeStatusWriter
  /** Injectable host-port probe used by tests and embedded runtimes. */
  hostPortAvailable?: (port: number) => Promise<boolean>
  /** Coalesce chat warmup/resource/browser bursts into one health probe. */
  healthCheckIntervalMs?: number
  /**
   * Readiness window for reattaching a persisted runtime before falling back
   * to the complete provisioning pipeline. Tests and embedded runtimes can
   * set this to 0 or inject `reattachProbe` to avoid real HTTP/VM probes.
   */
  reattachProbeTimeoutMs?: number
  /** Injectable persisted-runtime readiness probe. */
  reattachProbe?: (descriptor: ProjectRuntimeDescriptor, scope: 'all' | 'agent') => Promise<void>
}

export interface ProjectRuntimeCloseOptions {
  /**
   * Stop the physical Project VMs. The application supervisor passes false
   * during a normal Agent Host restart so durable VMs stay running and the
   * next process can reattach to them. Explicit maintenance/validation paths
   * keep the historical destructive shutdown by passing true.
   */
  stopRuntimes?: boolean
}

interface PersistedRuntimeSecrets {
  opensandboxApiKey: string
  browserApiToken: string
  browserTokenSecret: string
}

interface PersistedProjectPorts {
  projectId: string
  opensandbox: number
  browserHost: number
  codeServer?: number
  supabaseGateway?: number
  supabaseDatabase?: number
  supabasePooler?: number
  desktop?: number
  allocatedAt: string
}

interface PersistedGitPreviewSessionBinding {
  version: 1
  projectId: string
  userId: string
  workspaceId: string
  sessionId: string
  ref: string
}

const SAFE_SESSION_IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

function port(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1024 || value > 65_000) throw new AgentHostError('INVALID_BODY', `${label} is invalid`)
  return value
}

async function isLoopbackPortAvailable(candidate: number): Promise<boolean> {
  return new Promise<boolean>((resolveAvailability) => {
    const server = createServer()
    server.unref()
    server.once('error', () => resolveAvailability(false))
    server.listen(candidate, '127.0.0.1', () => {
      server.close((error) => resolveAvailability(!error))
    })
  })
}

function randomSecret(): string {
  return randomBytes(32).toString('base64url')
}

function projectGitPreviewWorktreeRoot(workspacePath: string): string {
  return resolveGuestPath(workspacePath, '..', '.openlink-preview-worktrees')
}

function projectDiskMode(value: unknown): ProjectVmDiskMode | undefined {
  return value === 'thin' || value === 'thick' ? value : undefined
}

const UBUNTU_DESKTOP_ISO_NAME = 'ubuntu-26.10-desktop-amd64.iso'
const UBUNTU_DESKTOP_ISO_URL = `https://releases.ubuntu.com/26.10/${UBUNTU_DESKTOP_ISO_NAME}`
const UBUNTU_DESKTOP_ISO_SHA256 = '19efc38dde60055b192526bfbba075ac1da23992f1b006ddd41cbd30db0d9b0c'
const UBUNTU_DESKTOP_ISO_SIZE = '6615449600'
let ubuntuDesktopIsoDownload: Promise<void> | undefined

async function validUbuntuDesktopIso(path: string): Promise<boolean> {
  try {
    if (statSync(path).size !== Number(UBUNTU_DESKTOP_ISO_SIZE)) return false
    const marker = await readFile(`${path}.sha256`, 'utf8').catch(() => '')
    if (marker.trim() === UBUNTU_DESKTOP_ISO_SHA256) return true
    const digest = createHash('sha256')
    for await (const chunk of createReadStream(path)) digest.update(chunk)
    if (digest.digest('hex') !== UBUNTU_DESKTOP_ISO_SHA256) return false
    await writeFile(`${path}.sha256`, `${UBUNTU_DESKTOP_ISO_SHA256}\n`, { mode: 0o600 })
    return true
  } catch {
    return false
  }
}

async function ensureUbuntuDesktopIsoSource(path: string): Promise<void> {
  if (await validUbuntuDesktopIso(path)) return
  if (!ubuntuDesktopIsoDownload) {
    ubuntuDesktopIsoDownload = (async () => {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      const partial = `${path}.partial-${process.pid}`
      const signal = AbortSignal.timeout(30 * 60_000)
      const response = await fetch(UBUNTU_DESKTOP_ISO_URL, { signal })
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined)
        throw new AgentHostError('PROVISIONING_FAILED', `Canonical Ubuntu Desktop ISO download failed (HTTP ${response.status})`, { retryable: true })
      }
      const digest = createHash('sha256')
      const check = new Transform({
        transform(chunk, _encoding, callback) {
          digest.update(chunk)
          callback(null, chunk)
        },
      })
      try {
        await pipeline(Readable.from(response.body), check, createWriteStream(partial, { flags: 'w', mode: 0o600 }), { signal })
        if (statSync(partial).size !== Number(UBUNTU_DESKTOP_ISO_SIZE) || digest.digest('hex') !== UBUNTU_DESKTOP_ISO_SHA256) {
          throw new AgentHostError('PROVISIONING_FAILED', 'Downloaded Ubuntu Desktop ISO failed Canonical SHA-256 verification', { retryable: true })
        }
        await rename(partial, path)
        await writeFile(`${path}.sha256`, `${UBUNTU_DESKTOP_ISO_SHA256}\n`, { mode: 0o600 })
      } catch (error) {
        await rm(partial, { force: true }).catch(() => undefined)
        throw error
      }
    })()
  }
  try {
    await ubuntuDesktopIsoDownload
  } finally {
    ubuntuDesktopIsoDownload = undefined
  }
}

/**
 * ProjectRuntimeManager is the boundary between durable project VMs and
 * ephemeral session workloads. It never exposes a host path supplied by a
 * caller and serializes concurrent provisioning for the same project.
 */
export class ProjectRuntimeManager {
  private readonly stateRoot: string
  private readonly vmManager: ProjectVmManager
  private readonly machineDriver: ProjectVmMachineDriver
  private readonly serviceDriver: ProjectRuntimeServiceDriver
  private readonly architecture: ProjectRuntimeArchitecture
  private readonly ubuntuDesktopIsoSource?: string
  private readonly projectSupabaseSeed?: string
  private readonly images: {
    opensandboxImage: string
    browserHostImage: string
    execdImage: string
    egressImage: string
    agentWorkerImage: string
    agentRpcWorkerImage: string
    codeServerImage: string
    imageArchives?: Record<string, string>
  }
  private readonly projectPortBase: number
  private readonly projectPortRangeSize: number
  private readonly opensandboxPortOffset: number
  private readonly browserPortOffset: number
  private readonly codeServerPortOffset: number
  private readonly supabaseGatewayPortOffset: number
  private readonly supabaseDatabasePortOffset: number
  private readonly supabasePoolerPortOffset: number
  private readonly desktopPortOffset: number
  private readonly projectDesktop: boolean
  private readonly publicHost: string
  private readonly browserAllowedOrigins: string
  private readonly statusWriter?: ProjectRuntimeStatusWriter
  private readonly hostPortAvailable: (port: number) => Promise<boolean>
  private readonly active = new Map<string, ProjectRuntimeDescriptor>()
  private readonly healthyAt = new WeakMap<ProjectRuntimeDescriptor, number>()
  private readonly agentHealthyAt = new WeakMap<ProjectRuntimeDescriptor, number>()
  /** Coalesce concurrent leases/resources requests into one health probe. */
  private readonly healthProbes = new WeakMap<ProjectRuntimeDescriptor, Promise<void>>()
  private readonly agentHealthProbes = new WeakMap<ProjectRuntimeDescriptor, Promise<void>>()
  private readonly healthCheckIntervalMs: number
  private readonly reattachProbeTimeoutMs: number
  private readonly reattachProbe?: (descriptor: ProjectRuntimeDescriptor, scope: 'all' | 'agent') => Promise<void>
  private readonly pending = new Map<string, Promise<ProjectRuntimeDescriptor>>()
  private readonly forwards = new Map<string, ProjectVmPortForward[]>()
  private readonly portAllocations = new Map<string, ProjectRuntimeServicePorts>()
  /** Git initialization is independent from service provisioning, but must be
   * serialized because two first prompts can arrive for the same project. */
  private readonly gitInitializations = new Map<string, Promise<void>>()
  /** One expensive revision scan per project can run at a time. */
  private readonly sourceRevisionProbes = new Map<string, Promise<string | null>>()
  /** One preview workload per project/commit can be created at a time. */
  private readonly gitPreviewOpens = new Map<string, Promise<{ version: ProjectGitVersion; targetId: string }>>()
  /** A chat can be bound to one immutable source commit only. */
  private readonly gitPreviewBindingLocks = new Map<string, Promise<void>>()
  /**
   * Session storage is durable VM state. Repeated page leases must not pay
   * two remote mkdir/chmod round trips each time; cache the completed (or
   * in-flight) preparation per chat. `remove` clears it with the VM.
   */
  private readonly preparedSessions = new Map<string, Promise<string>>()
  // Health recovery, stop, and remove all mutate the same VM/service/tunnel
  // tuple. Serialize them per project so a failed health check cannot evict an
  // active descriptor while a concurrent stop observes the gap and returns
  // without cleaning the durable VM.
  private readonly lifecycleLocks = new Map<string, Promise<void>>()
  private portAllocationLock: Promise<void> = Promise.resolve()
  private closing = false

  constructor(options: ProjectRuntimeManagerOptions) {
    this.healthCheckIntervalMs = Math.max(0, options.healthCheckIntervalMs ?? 5_000)
    this.reattachProbeTimeoutMs = Math.max(0, options.reattachProbeTimeoutMs ?? 20_000)
    this.reattachProbe = options.reattachProbe
    this.stateRoot = resolve(options.stateRoot)
    this.vmManager = options.vmManager
    this.machineDriver = options.machineDriver
    this.serviceDriver = options.serviceDriver
    this.architecture = projectRuntimeArchitecture(this.vmManager.runtimeBackend, options.architecture)
    this.ubuntuDesktopIsoSource = options.ubuntuDesktopIsoSource?.trim() || undefined
    this.projectSupabaseSeed = options.projectSupabaseSeed?.trim()
      ? resolve(options.projectSupabaseSeed.trim())
      : undefined
    this.images = {
      opensandboxImage: options.opensandboxImage,
      browserHostImage: options.browserHostImage,
      execdImage: options.execdImage,
      egressImage: options.egressImage,
      agentWorkerImage: options.agentWorkerImage,
      agentRpcWorkerImage: options.agentRpcWorkerImage ?? options.agentWorkerImage,
      codeServerImage: options.codeServerImage ?? 'openlink/code-server:dev',
      imageArchives: options.imageArchives,
    }
    // OpenSandbox allocates sandbox ingress ports from 44000-50000 inside the
    // project VM. Keep the two long-lived control-plane endpoints outside that
    // range so a session cannot collide with its own OpenSandbox/Browser Host.
    this.projectPortBase = port(options.projectPortBase ?? 57_000, 'projectPortBase')
    this.projectPortRangeSize = options.projectPortRangeSize ?? 1_000
    this.opensandboxPortOffset = options.opensandboxPortOffset ?? 0
    this.browserPortOffset = options.browserPortOffset ?? 1_000
    this.codeServerPortOffset = options.codeServerPortOffset ?? 2_000
    this.supabaseGatewayPortOffset = options.supabaseGatewayPortOffset ?? 3_000
    this.supabaseDatabasePortOffset = options.supabaseDatabasePortOffset ?? 4_000
    this.supabasePoolerPortOffset = options.supabasePoolerPortOffset ?? 5_000
    this.desktopPortOffset = options.desktopPortOffset ?? 6_000
    this.projectDesktop = options.projectDesktop === true
    const offsets = [this.opensandboxPortOffset, this.browserPortOffset, this.codeServerPortOffset, this.supabaseGatewayPortOffset, this.supabaseDatabasePortOffset, this.supabasePoolerPortOffset, this.desktopPortOffset]
    if (offsets.some((offset) => !Number.isSafeInteger(offset) || offset < 0) || new Set(offsets).size !== offsets.length) {
      throw new AgentHostError('INVALID_BODY', 'Project runtime port offsets are invalid')
    }
    if (!Number.isSafeInteger(this.projectPortRangeSize) || this.projectPortRangeSize < 1) {
      throw new AgentHostError('INVALID_BODY', 'Project runtime port range size is invalid')
    }
    const highestPort = this.projectPortBase + this.projectPortRangeSize - 1
      + Math.max(this.opensandboxPortOffset, this.browserPortOffset + 101, this.codeServerPortOffset, this.supabaseGatewayPortOffset, this.supabaseDatabasePortOffset, this.supabasePoolerPortOffset, this.desktopPortOffset)
    if (highestPort > 65_000) throw new AgentHostError('INVALID_BODY', 'Project runtime port range exceeds 65000')
    this.publicHost = options.publicHost ?? '127.0.0.1'
    this.browserAllowedOrigins = options.browserAllowedOrigins?.trim() || 'http://localhost:3000'
    this.statusWriter = options.statusWriter
    this.hostPortAvailable = options.hostPortAvailable ?? isLoopbackPortAvailable
    if (!this.images.opensandboxImage || !this.images.browserHostImage || !this.images.execdImage || !this.images.egressImage) {
      throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project runtime images are required')
    }
  }

  async ensure(projectId: string, requestedDiskMode?: ProjectVmDiskMode, scope: 'all' | 'agent' = 'all'): Promise<ProjectRuntimeDescriptor> {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    return this.withLifecycleLock(projectId, async () => {
      if (this.closing) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project runtime manager is shutting down', { retryable: true })
      let existing = this.active.get(projectId)
      if (existing && existing.runtimeConfigRevision !== PROJECT_RUNTIME_CONFIG_REVISION) {
        this.active.delete(projectId)
        await this.closeForwards(projectId)
        existing = undefined
      }
      if (existing) {
        existing = await this.reconcileExistingRuntime(existing)
        this.active.set(projectId, existing)
        if (requestedDiskMode && existing.diskMode !== requestedDiskMode) {
          throw new AgentHostError('PROVISIONING_FAILED', `Project runtime disk mode is immutable (${existing.diskMode} != ${requestedDiskMode})`)
        }
        try {
          const healthCache = scope === 'agent' ? this.agentHealthyAt : this.healthyAt
          const checkedAt = healthCache.get(existing)
          if (checkedAt !== undefined && Date.now() - checkedAt < this.healthCheckIntervalMs) return existing
          await this.probeRuntimeHealth(existing, scope)
          healthCache.set(existing, Date.now())
          return existing
        } catch (error) {
          // Slow optional Browser/Studio services are not evidence that the VM
          // disappeared. Closing its forwards here invalidates every already
          // created Worker handle (including the cleanup endpoint) and leaks
          // workloads when the next warmup creates replacements. Fail this
          // probe retryably and retain the descriptor/tunnels for the retry.
          if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
            throw new AgentHostError('PROJECT_BACKEND_UNAVAILABLE', 'Project runtime health probe timed out; existing sessions were preserved', { retryable: true })
          }
          // A VM/container can disappear outside this process while the in-memory
          // descriptor remains. Evict the stale descriptor and rebuild it on the
          // same durable Project VM before the caller reaches a dead endpoint.
          if (this.active.get(projectId) === existing) this.active.delete(projectId)
          await this.closeForwards(projectId)
          console.error(`OpenLink project runtime ${projectId} failed health check: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      const pending = this.pending.get(projectId)
      if (pending) {
        const descriptor = await pending
        if (requestedDiskMode && descriptor.diskMode !== requestedDiskMode) {
          throw new AgentHostError('PROVISIONING_FAILED', `Project runtime disk mode is immutable (${descriptor.diskMode} != ${requestedDiskMode})`)
        }
        return descriptor
      }
      // A durable descriptor written by a previous Agent Host is the normal
      // case after an application restart. Reattach the already-running VM
      // and its resident services instead of replaying the complete
      // provisioning pipeline (image checks, container reconciliation and
      // Supabase bootstrap) on the first chat request. The full path remains
      // the fallback whenever the persisted state is stale or unhealthy.
      const reattached = await this.reattachPersistedRuntime(projectId, requestedDiskMode, scope)
      if (reattached) {
        this.active.set(projectId, reattached)
        if (scope === 'agent') this.agentHealthyAt.set(reattached, Date.now())
        else this.healthyAt.set(reattached, Date.now())
        return reattached
      }
      await this.assertPersistedArchitecture(projectId)
      const diskMode = await this.resolveDiskMode(projectId, requestedDiskMode)
      const task = this.provision(projectId, diskMode)
      this.pending.set(projectId, task)
      try {
        const descriptor = await task
        this.active.set(projectId, descriptor)
        this.healthyAt.set(descriptor, Date.now())
        return descriptor
      } finally {
        this.pending.delete(projectId)
      }
    })
  }

  /**
   * Reattach a healthy persisted Project runtime without recreating its
   * services. Returns undefined when the descriptor is missing, incompatible
   * with the current image revision, or not reachable; the caller then runs
   * the authoritative provisioning path.
   */
  private async reattachPersistedRuntime(
    projectId: string,
    requestedDiskMode?: ProjectVmDiskMode,
    scope: 'all' | 'agent' = 'all',
  ): Promise<ProjectRuntimeDescriptor | undefined> {
    const projectStateRoot = resolve(this.stateRoot, 'projects', projectId)
    let persisted: Record<string, unknown>
    try {
      persisted = JSON.parse(await readFile(resolve(projectStateRoot, 'runtime.json'), 'utf8')) as Record<string, unknown>
    } catch {
      return undefined
    }
    if (persisted.status !== 'ready' || persisted.projectId !== projectId) return undefined
    const diskMode = projectDiskMode(persisted.diskMode) ?? 'thin'
    if (requestedDiskMode && requestedDiskMode !== diskMode) {
      throw new AgentHostError('PROVISIONING_FAILED', `Project runtime disk mode is immutable (${diskMode} != ${requestedDiskMode})`)
    }
    const machineName = this.vmManager.machineName(projectId)
    const workspacePath = this.vmManager.workspacePath(projectId)
    if (persisted.machineName !== machineName
      || persisted.workspacePath !== workspacePath
      || persisted.backend !== this.vmManager.runtimeBackend
      || projectRuntimeArchitecture(String(persisted.backend), persisted.architecture) !== this.architecture) return undefined

    const ports = persisted.servicePorts as Partial<ProjectRuntimeServicePorts> | undefined
    if (!ports || !this.isValidPortSet(ports.opensandbox, ports.browserHost, ports.codeServer, ports.supabaseGateway, ports.supabaseDatabase, ports.supabasePooler, ports.desktop)) return undefined
    const servicePorts = ports as ProjectRuntimeServicePorts
    const sessionStorageRoot = `${workspacePath}/.openlink/sessions`
    if (typeof persisted.sessionStorageRoot === 'string' && persisted.sessionStorageRoot !== sessionStorageRoot) return undefined
    const isoPath = persisted.ubuntuDesktopIsoPath
    if (isoPath !== undefined && (typeof isoPath !== 'string' || !isoPath.startsWith(`${workspacePath}/`))) return undefined
    const supabase = persisted.supabase as Record<string, unknown> | undefined
    if (!supabase || supabase.projectId !== projectId
      || supabase.url !== `http://127.0.0.1:${servicePorts.supabaseGateway}`
      || typeof supabase.publishableKey !== 'string'
      || typeof supabase.anonKey !== 'string'
      || typeof supabase.revision !== 'string') return undefined

    // A rebuilt runtime image is an identity change for every resident
    // service. Let the provisioning path re-import archives and replace stale
    // containers instead of adopting them from the persisted descriptor.
    const currentRevisions = this.imageArchiveVersions()
    if (currentRevisions) {
      const recordedRevisions = persisted.imageRevisions
      if (recordedRevisions && typeof recordedRevisions === 'object' && !Array.isArray(recordedRevisions)) {
        const recorded = recordedRevisions as Record<string, unknown>
        if (Object.entries(currentRevisions).some(([image, revision]) => recorded[image] !== revision)) return undefined
      } else if (currentRevisions[this.images.agentWorkerImage] !== persisted.agentWorkerRevision) {
        // Descriptors written before imageRevisions existed only persisted the
        // worker archive revision; keep that compatibility check.
        return undefined
      }
    }

    let secrets: Partial<PersistedRuntimeSecrets>
    try {
      secrets = JSON.parse(await readFile(resolve(projectStateRoot, 'runtime-secrets.json'), 'utf8')) as Partial<PersistedRuntimeSecrets>
    } catch {
      return undefined
    }
    if (!secrets.opensandboxApiKey || !secrets.browserApiToken || !secrets.browserTokenSecret) return undefined

    const descriptor: ProjectRuntimeDescriptor = {
      projectId,
      machineName,
      workspacePath,
      architecture: this.architecture,
      backend: this.vmManager.runtimeBackend,
      diskMode,
      status: 'ready',
      servicePorts,
      opensandboxEndpoint: `http://${this.publicHost}:${servicePorts.opensandbox}`,
      opensandboxApiKey: secrets.opensandboxApiKey,
      browserHostEndpoint: `http://${this.publicHost}:${servicePorts.browserHost}`,
      browserApiToken: secrets.browserApiToken,
      browserTokenSecret: secrets.browserTokenSecret,
      codeServerEndpoint: `http://${this.publicHost}:${servicePorts.codeServer}`,
      ...(this.projectDesktop ? { desktopEndpoint: `http://${this.publicHost}:${servicePorts.desktop}` } : {}),
      sessionStorageRoot,
      ...(typeof isoPath === 'string' ? { ubuntuDesktopIsoPath: isoPath } : {}),
      agentWorkerImage: typeof persisted.agentWorkerImage === 'string' ? persisted.agentWorkerImage : this.images.agentWorkerImage,
      ...(typeof persisted.agentWorkerRevision === 'string' ? { agentWorkerRevision: persisted.agentWorkerRevision } : {}),
      agentRpcWorkerImage: typeof persisted.agentRpcWorkerImage === 'string' ? persisted.agentRpcWorkerImage : this.images.agentRpcWorkerImage,
      codeServerImage: typeof persisted.codeServerImage === 'string' ? persisted.codeServerImage : this.images.codeServerImage,
      supabase: {
        url: supabase.url,
        publishableKey: supabase.publishableKey,
        anonKey: supabase.anonKey,
        revision: supabase.revision,
      },
      egressMode: persisted.egressMode === 'disabled' ? 'disabled' : 'sidecar',
    }

    try {
      // Probe the persisted endpoints before booting anything. A VM that is
      // already running exposes its published ports immediately; a stopped
      // VM falls through to provisioning, which starts and reconciles it in
      // one authoritative pass instead of probing twice.
      if (this.machineDriver.isMachineRunning
        && !await this.machineDriver.isMachineRunning(machineName).catch(() => false)) {
        return undefined
      }
      if (this.machineDriver.forwardPort) {
        const forwards: ProjectVmPortForward[] = []
        try {
          forwards.push(await this.machineDriver.forwardPort(machineName, servicePorts.opensandbox, 'opensandbox'))
          forwards.push(await this.machineDriver.forwardPort(machineName, servicePorts.browserHost, 'browserHost'))
          forwards.push(await this.machineDriver.forwardPort(machineName, servicePorts.codeServer, 'codeServer'))
        } catch (error) {
          await Promise.allSettled(forwards.map((forward) => forward.close()))
          throw error
        }
        this.forwards.set(projectId, forwards)
        descriptor.opensandboxEndpoint = `http://${this.publicHost}:${forwards[0]!.localPort}`
        descriptor.browserHostEndpoint = `http://${this.publicHost}:${forwards[1]!.localPort}`
        descriptor.codeServerEndpoint = `http://${this.publicHost}:${forwards[2]!.localPort}`
      }

      // Resident services may still be starting after a guest reboot. Give
      // them a bounded window before declaring the persisted descriptor
      // unusable and falling back to provisioning.
      const deadline = Date.now() + this.reattachProbeTimeoutMs
      const probe = this.reattachProbe ?? ((candidate: ProjectRuntimeDescriptor, targetScope: 'all' | 'agent') => this.assertRuntimeHealthy(candidate, targetScope))
      let lastError: unknown
      while (Date.now() < deadline) {
        try {
          await probe(descriptor, scope)
          return descriptor
        } catch (error) {
          lastError = error
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 500))
      }
      throw lastError instanceof Error ? lastError : new Error('Project runtime did not become healthy')
    } catch (error) {
      await this.closeForwards(projectId).catch(() => undefined)
      console.warn(`OpenLink project runtime ${projectId} fast reattach failed; provisioning instead: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  /**
   * Return the descriptor already owned by this Agent Host without starting
   * health checks or provisioning a Project VM. Destructive/session cleanup
   * paths use this deliberately: cleanup must be idempotent and must never
   * turn a stopped project back on just to send a DELETE request.
   */
  getActive(projectId: string): ProjectRuntimeDescriptor | undefined {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    return this.active.get(projectId)
  }

  async manageSupabase(projectId: string, request: ProjectSupabaseManagementRequest): Promise<Record<string, unknown>> {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runner) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM driver cannot manage Project Supabase')
    // Management reads must remain available while the non-interactive
    // restore sweep is reconciling OpenSandbox/Browser services. In
    // particular, an Agent Host restart must not make a healthy Project
    // Supabase instance wait behind image imports for unrelated project
    // services. Verify the VM-local Supabase state first, then fall back to
    // the complete runtime provisioning path only when it is not ready.
    let target = await this.readReadySupabaseManagementTarget(projectId, runner)
    if (!target) {
      let descriptor: ProjectRuntimeDescriptor
      try {
        descriptor = await this.ensure(projectId)
      } catch (error) {
        if (error instanceof AgentHostError && /disk mode is required/i.test(error.message)) descriptor = await this.ensure(projectId, 'thin')
        else throw error
      }
      target = {
        machineName: descriptor.machineName,
        workspacePath: descriptor.workspacePath,
        servicePorts: descriptor.servicePorts,
      }
    }
    const args = [
      '-n', '/var/lib/openlink/project-supabase-runtime', 'manage',
      '--project-id', projectId,
      '--workspace', target.workspacePath,
      '--state-root', '/var/lib/openlink/project-supabase',
      '--gateway-port', String(target.servicePorts.supabaseGateway),
      '--database-port', String(target.servicePorts.supabaseDatabase),
      '--pooler-port', String(target.servicePorts.supabasePooler),
      '--operation', request.operation,
      ...(request.query ? ['--query', request.query] : []),
      ...(request.service ? ['--service', request.service] : []),
      '--mode', request.mode ?? 'restricted',
    ]
    let result
    try {
      result = await runner(target.machineName, 'sudo', args)
    } catch (error) {
      throw new AgentHostError('PROJECT_BACKEND_UNAVAILABLE', `Project Supabase management failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    }
    try {
      const value = JSON.parse(result.stdout) as unknown
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('result is not an object')
      return value as Record<string, unknown>
    } catch {
      throw new AgentHostError('PROJECT_BACKEND_UNAVAILABLE', 'Project Supabase management returned invalid JSON', { retryable: true })
    }
  }

  /**
   * Proxies one Studio HTTP request through the Project VM controller. The
   * controller injects the dashboard Basic credential inside the guest, so
   * neither the browser nor Agent Host ever receives that credential.
   */
  async proxySupabaseStudio(projectId: string, request: ProjectSupabaseStudioProxyRequest): Promise<ProjectSupabaseStudioProxyResponse> {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runner) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM driver cannot proxy Project Supabase Studio')
    let target = await this.readReadySupabaseManagementTarget(projectId, runner)
    if (!target) {
      let descriptor: ProjectRuntimeDescriptor
      try {
        descriptor = await this.ensure(projectId)
      } catch (error) {
        if (error instanceof AgentHostError && /disk mode is required/i.test(error.message)) descriptor = await this.ensure(projectId, 'thin')
        else throw error
      }
      target = {
        machineName: descriptor.machineName,
        workspacePath: descriptor.workspacePath,
        servicePorts: descriptor.servicePorts,
      }
    }
    const args = [
      '-n', '/var/lib/openlink/project-supabase-runtime', 'studio-proxy',
      '--project-id', projectId,
      '--workspace', target.workspacePath,
      '--state-root', '/var/lib/openlink/project-supabase',
      '--gateway-port', String(target.servicePorts.supabaseGateway),
      '--database-port', String(target.servicePorts.supabaseDatabase),
      '--pooler-port', String(target.servicePorts.supabasePooler),
      '--method', request.method,
      '--path', request.path,
      ...(request.headers && Object.keys(request.headers).length ? ['--headers-base64', Buffer.from(JSON.stringify(request.headers)).toString('base64url')] : []),
      ...(request.bodyBase64 ? ['--body-base64', request.bodyBase64] : []),
    ]
    let result
    try {
      result = await runner(target.machineName, 'sudo', args)
    } catch (error) {
      throw new AgentHostError('PROJECT_BACKEND_UNAVAILABLE', `Project Supabase Studio proxy failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    }
    try {
      const value = JSON.parse(result.stdout) as Partial<ProjectSupabaseStudioProxyResponse>
      const status = value.status
      if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599
        || !value.headers || typeof value.headers !== 'object' || Array.isArray(value.headers)
        || typeof value.bodyBase64 !== 'string' || !/^[A-Za-z0-9_-]*$/.test(value.bodyBase64)) {
        throw new Error('invalid response')
      }
      const headers: Record<string, string> = {}
      for (const [name, candidate] of Object.entries(value.headers)) {
        if (!/^[a-z][a-z0-9-]{0,63}$/i.test(name) || typeof candidate !== 'string' || candidate.length > 8_192 || /[\r\n\u0000]/.test(candidate)) throw new Error('invalid response header')
        headers[name.toLowerCase()] = candidate
      }
      return { status, headers, bodyBase64: value.bodyBase64 }
    } catch {
      throw new AgentHostError('PROJECT_BACKEND_UNAVAILABLE', 'Project Supabase Studio proxy returned invalid JSON', { retryable: true })
    }
  }

  /**
   * Returns the browser-safe Project Supabase descriptor. This deliberately
   * shares the management fast path so a healthy backend is not held behind
   * a restore sweep for unrelated project services after an Agent Host
   * restart.
   */
  async describeSupabase(projectId: string): Promise<ProjectRuntimeDescriptor['supabase'] | null> {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runner) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM driver cannot describe Project Supabase')
    let target = await this.readReadySupabaseManagementTarget(projectId, runner)
    if (!target) {
      let descriptor: ProjectRuntimeDescriptor
      try {
        descriptor = await this.ensure(projectId)
      } catch (error) {
        if (error instanceof AgentHostError && /disk mode is required/i.test(error.message)) descriptor = await this.ensure(projectId, 'thin')
        else throw error
      }
      return descriptor.supabase ?? null
    }
    try {
      const result = await runner(target.machineName, 'sudo', [
        '-n', '/var/lib/openlink/project-supabase-runtime', 'public',
        '--project-id', projectId,
        '--workspace', target.workspacePath,
        '--state-root', '/var/lib/openlink/project-supabase',
        '--gateway-port', String(target.servicePorts.supabaseGateway),
        '--database-port', String(target.servicePorts.supabaseDatabase),
        '--pooler-port', String(target.servicePorts.supabasePooler),
      ])
      const value = JSON.parse(result.stdout) as Record<string, unknown>
      if (value.projectId !== projectId
        || value.url !== `http://127.0.0.1:${target.servicePorts.supabaseGateway}`
        || typeof value.publishableKey !== 'string' || !value.publishableKey.startsWith('sb_publishable_')
        || typeof value.anonKey !== 'string' || value.anonKey.split('.').length !== 3
        || typeof value.revision !== 'string') {
        throw new Error('Project Supabase public descriptor failed validation')
      }
      return value as ProjectRuntimeDescriptor['supabase']
    } catch (error) {
      throw new AgentHostError('PROJECT_BACKEND_UNAVAILABLE', `Project Supabase descriptor failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    }
  }

  private async readReadySupabaseManagementTarget(
    projectId: string,
    runner: NonNullable<ProjectVmMachineDriver['runInMachine']>,
  ): Promise<Pick<ProjectRuntimeDescriptor, 'machineName' | 'workspacePath' | 'servicePorts'> | undefined> {
    let persisted: Record<string, unknown>
    try {
      persisted = JSON.parse(await readFile(resolve(this.stateRoot, 'projects', projectId, 'runtime.json'), 'utf8')) as Record<string, unknown>
    } catch {
      return undefined
    }
    if (persisted.projectId !== projectId || persisted.status !== 'ready'
      || typeof persisted.machineName !== 'string' || typeof persisted.workspacePath !== 'string') return undefined
    const servicePorts = await this.readPersistedProjectPorts(projectId)
    if (!servicePorts) return undefined
    try {
      const result = await runner(persisted.machineName, 'sudo', [
        '-n', '/var/lib/openlink/project-supabase-runtime', 'status',
        '--project-id', projectId,
        '--workspace', persisted.workspacePath,
        '--state-root', '/var/lib/openlink/project-supabase',
        '--gateway-port', String(servicePorts.supabaseGateway),
        '--database-port', String(servicePorts.supabaseDatabase),
        '--pooler-port', String(servicePorts.supabasePooler),
      ])
      const state = JSON.parse(result.stdout) as Record<string, unknown>
      if (state.projectId !== projectId || state.status !== 'ready'
        || state.gatewayPort !== servicePorts.supabaseGateway
        || state.databasePort !== servicePorts.supabaseDatabase
        || state.poolerPort !== servicePorts.supabasePooler) return undefined
      return { machineName: persisted.machineName, workspacePath: persisted.workspacePath, servicePorts }
    } catch {
      return undefined
    }
  }

  /**
   * Check whether this host has a durable Project runtime record without
   * starting the VM. Cleanup APIs use this to distinguish an old browser or
   * agent session that belongs to a real Project from an arbitrary id. The
   * record intentionally contains no runtime credentials; it is only a
   * restart-safe existence marker.
   */
  async hasPersistedRuntime(projectId: string): Promise<boolean> {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    try {
      const value = JSON.parse(await readFile(resolve(this.stateRoot, 'projects', projectId, 'runtime.json'), 'utf8')) as Record<string, unknown>
      // `stopped` is an intentional terminal marker. Browser/agent cleanup
      // must not boot a VM that was explicitly stopped just to discover that
      // its old workload is already gone. A runtime in `error`/`deleting`
      // state, however, may still have a live machine or tunnel after a
      // failed cleanup and must be rehydrated so the retry can reclaim it.
      return value.projectId === projectId && ['ready', 'error', 'deleting'].includes(String(value.status))
    } catch {
      return false
    }
  }

  /**
   * Reattach every locally persisted Project VM during Agent Host startup.
   * Project VMs are long-lived application resources, so a process restart
   * must not leave them physically powered off until the user happens to
   * click a project again. Provisioning is serialized here to avoid starting
   * multiple 8 GiB VMs at once on a development host. A single broken project
   * is reported and skipped so it cannot prevent the rest of the application
   * from becoming available.
   */
  async restorePersistedRuntimes(): Promise<void> {
    const projectsRoot = resolve(this.stateRoot, 'projects')
    let entries
    try {
      entries = await readdir(projectsRoot, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    const projectIds = entries
      .filter((entry) => entry.isDirectory() && isProjectId(entry.name))
      .map((entry) => entry.name)
      .sort()
    for (const projectId of projectIds) {
      let status: unknown
      let backend: unknown
      let architecture: unknown
      let runtimeConfigRevision: unknown
      try {
        const persisted = JSON.parse(await readFile(resolve(projectsRoot, projectId, 'runtime.json'), 'utf8')) as Record<string, unknown>
        status = persisted.status
        backend = persisted.backend
        architecture = persisted.architecture
        runtimeConfigRevision = persisted.runtimeConfigRevision
      } catch {
        continue
      }
      // A project belongs to the architecture that created its durable VM.
      // Never auto-provision the other mode during startup: the previous VM
      // may still be running, and silently replacing its descriptor can leave
      // two VMs on the same project and host port set.
      const persistedArchitecture = typeof backend === 'string' ? projectRuntimeArchitecture(backend, architecture) : undefined
      if (persistedArchitecture && persistedArchitecture !== this.architecture) {
        console.warn(`OpenLink persisted Project VM restore skipped ${projectId}: recorded for ${persistedArchitecture}, this Agent Host runs ${this.architecture}`)
        continue
      }
      // Only a runtime which was successfully ready when the supervisor
      // stopped is eligible for automatic reattachment. `stopped` is an
      // explicit terminal state and `error` needs an explicit retry; eagerly
      // replaying either at startup can consume the host with stale VM image
      // imports and disrupt unrelated interactive projects.
      if (status !== 'ready') continue
      try {
        // A resident container configuration change must reconcile existing
        // services, not take the fast reattach path with the old OpenSandbox
        // config. Provisioning is idempotent and keeps the same VM/disk.
        if (runtimeConfigRevision !== PROJECT_RUNTIME_CONFIG_REVISION) {
          await this.provision(projectId, 'thin')
        } else {
          await this.ensure(projectId)
        }
      } catch (error) {
        console.error(`OpenLink persisted Project VM restore failed for ${projectId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  async stop(projectId: string): Promise<void> {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    await this.withLifecycleLock(projectId, async () => {
      const descriptor = this.active.get(projectId)
        ?? (this.pending.get(projectId) ? await this.pending.get(projectId) : undefined)
      // Stopping an absent runtime must never provision a brand-new VM just to
      // stop it. This is common during shutdown and after an Agent Host restart.
      if (!descriptor) return
      let failure: unknown
      let machineStopped = false
      try {
        await this.stopProjectSupabase(descriptor.machineName, projectId, descriptor.workspacePath, descriptor.servicePorts)
      } catch (error) {
        failure = error
      }
      try {
        await this.serviceDriver.stopServices(this.serviceInput(descriptor))
      } catch (error) {
        failure ??= error
      }
      try {
        await this.vmManager.stop(projectId)
        machineStopped = true
      } catch (error) {
        failure ??= error
      }
      // A failed service stop must not keep a host-side tunnel open forever.
      // Closing it is independent from the guest cleanup outcome, but a failed
      // tunnel close is still part of the operation result and remains tracked
      // for a later retry.
      try {
        await this.closeForwards(projectId)
      } catch (error) {
        failure ??= error
      }
      if (machineStopped) this.active.delete(projectId)
      try {
        await this.persistDescriptorState(descriptor, machineStopped && !failure ? 'stopped' : 'error', failure)
      } catch (error) {
        failure ??= error
      }
      await this.writeStatus({
        projectId: descriptor.projectId,
        backend: descriptor.backend,
        machineName: descriptor.machineName,
        workspacePath: descriptor.workspacePath,
        status: failure ? 'error' : 'stopped',
        opensandboxEndpoint: descriptor.opensandboxEndpoint,
        browserHostEndpoint: descriptor.browserHostEndpoint,
        ...(failure ? { lastError: failure instanceof Error ? failure.message : String(failure) } : {}),
      })
      if (failure) throw failure
    })
  }

  /**
   * Report whether the Project-level desktop is running or frozen. A missing
   * unit (container runtimes, older bases) is reported as unsupported instead
   * of failing a caller that only wants an optimization.
   */
  async desktopStatus(projectId: string): Promise<ProjectDesktopControlResult> {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    const runInMachine = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runInMachine) return { suspended: false, state: 'unsupported' }
    let output: string
    try {
      const result = await runInMachine(this.vmManager.machineName(projectId), 'sudo', [
        '-n', 'systemctl', 'show', '-p', 'ActiveState,FreezerState', 'openlink-desktop.service',
      ])
      output = result.stdout
    } catch {
      return { suspended: false, state: 'unsupported' }
    }
    const values = new Map<string, string>()
    for (const line of output.split('\n')) {
      const separator = line.indexOf('=')
      if (separator > 0) values.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim())
    }
    if (values.get('FreezerState') === 'frozen') return { suspended: true, state: 'suspended' }
    switch (values.get('ActiveState')) {
      case 'active': return { suspended: false, state: 'running' }
      case 'inactive': return { suspended: false, state: 'stopped' }
      case 'failed': return { suspended: false, state: 'failed' }
      default: return { suspended: false, state: 'unsupported' }
    }
  }

  /**
   * Freeze the desktop cgroup. The VM, its containers and agent work keep
   * running; only the desktop process tree stops consuming CPU. Resuming is a
   * scheduler wake-up, not a GNOME boot.
   */
  async suspendDesktop(projectId: string): Promise<ProjectDesktopControlResult> {
    const current = await this.desktopStatus(projectId)
    if (current.state !== 'running') return current
    const runInMachine = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runInMachine) return { suspended: false, state: 'unsupported' }
    try {
      await runInMachine(this.vmManager.machineName(projectId), 'sudo', [
        '-n', 'systemctl', 'freeze', 'openlink-desktop.service',
      ])
    } catch {
      return { suspended: false, state: 'unsupported' }
    }
    return this.desktopStatus(projectId)
  }

  async resumeDesktop(projectId: string): Promise<ProjectDesktopControlResult> {
    const current = await this.desktopStatus(projectId)
    if (current.state !== 'suspended') return current
    const runInMachine = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runInMachine) return { suspended: false, state: 'unsupported' }
    try {
      await runInMachine(this.vmManager.machineName(projectId), 'sudo', [
        '-n', 'systemctl', 'thaw', 'openlink-desktop.service',
      ])
    } catch (error) {
      throw new AgentHostError('PROJECT_BACKEND_UNAVAILABLE', `Could not thaw the Project desktop: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    }
    return this.desktopStatus(projectId)
  }

  async fillBotChromeLogin(projectId: string, login: {
    botId: string; origin: string; url: string; username: string; password: string
  }): Promise<{ outcome: string }> {
    const run = this.machineDriver.runInMachineWithInput
    if (!run) return { outcome: 'unavailable' }
    const input = Buffer.from(JSON.stringify(login))
    try {
      const result = await run.call(this.machineDriver, this.vmManager.machineName(projectId), 'sudo', [
        '-n', '/usr/local/bin/node', '/opt/openlink/desktop/vault-chrome.mjs', 'fill',
      ], input)
      const { outcome } = JSON.parse(result.stdout)
      return { outcome: ['filled', 'form-unavailable', 'page-changed', 'invalid'].includes(outcome) ? outcome : 'unavailable' }
    } catch {
      return { outcome: 'unavailable' }
    } finally {
      input.fill(0)
    }
  }

  async prepareSessionStorage(projectId: string, userId: string, workspaceId: string, sessionId: string): Promise<string> {
    for (const [value, label] of [[userId, 'userId'], [workspaceId, 'workspaceId'], [sessionId, 'sessionId']] as const) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) throw new AgentHostError('INVALID_BODY', `${label} is invalid`)
    }
    const key = `${projectId}:${userId}:${workspaceId}:${sessionId}`
    const existing = this.preparedSessions.get(key)
    if (existing) return existing
    // Keep the cache bounded across long-lived processes with chat churn.
    if (this.preparedSessions.size >= 2_048) {
      const oldest = this.preparedSessions.keys().next().value
      if (oldest !== undefined) this.preparedSessions.delete(oldest)
    }
    const task = this.prepareSessionStorageOnce(projectId, userId, workspaceId, sessionId)
    this.preparedSessions.set(key, task)
    try {
      return await task
    } catch (error) {
      if (this.preparedSessions.get(key) === task) this.preparedSessions.delete(key)
      throw error
    }
  }

  async manageBotSnapshots(projectId: string, userId: string, workspaceId: string, botKey: string, request: BotSnapshotAction): Promise<Record<string, unknown>> {
    const runtime = await this.ensure(projectId, undefined, 'agent')
    const run = this.machineDriver.runInMachineWithInput
    if (runtime.backend !== 'qemu-kvm' || !run) return { status: 'unavailable' }
    const { root } = createSessionStorageLayout(runtime.sessionStorageRoot, userId, workspaceId, botKey)
    const result = await run.call(this.machineDriver, runtime.machineName, 'sudo', [
      '-n', '/usr/bin/python3', '-', root, botSnapshotStore(projectId, userId, workspaceId, botKey), request.action, 'id' in request ? request.id : '',
    ], Buffer.from(BOT_PRIVATE_SNAPSHOT_SCRIPT))
    return JSON.parse(result.stdout) as Record<string, unknown>
  }

  private async prepareSessionStorageOnce(projectId: string, userId: string, workspaceId: string, sessionId: string): Promise<string> {
    const descriptor = await this.ensure(projectId, undefined, 'agent')
    const root = `${descriptor.sessionStorageRoot}/${userId}/${workspaceId}/${sessionId}`
    if (!this.machineDriver.runInMachine) return root
    // The ISO desktop shares one installed golden qcow2 per Project VM and
    // gives each chat its own thin overlay. Create the shared cache directory
    // in the same round trip that materialises the session storage so a
    // recovered runtime never needs a second remote command per lease.
    const desktopCacheRoot = resolveGuestPath(descriptor.sessionStorageRoot, '.runtime', 'desktop')
    await this.machineDriver.runInMachine(descriptor.machineName, 'mkdir', [
      '-p', root, `${root}/workspace`, `${root}/pi-sessions`, `${root}/artifacts`, `${root}/logs`, `${root}/worker`,
      ...(descriptor.ubuntuDesktopIsoPath ? [desktopCacheRoot] : []),
    ])
    // OpenSandbox execd runs the worker as uid 1000, while the Project VM
    // driver creates this bind-mounted session directory as root.  Keep the
    // project/session parent private, but make the per-session mount writable
    // so Pi can append its native JSONL log and runtime artifacts.
    await this.machineDriver.runInMachine(descriptor.machineName, 'chmod', ['777', root])
    return root
  }

  private forgetPreparedSessions(projectId: string): void {
    const prefix = `${projectId}:`
    for (const key of this.preparedSessions.keys()) {
      if (key.startsWith(prefix)) this.preparedSessions.delete(key)
    }
  }

  async persistCodexThreadId(projectId: string, userId: string, workspaceId: string, sessionId: string, threadId: string): Promise<void> {
    const root = await this.prepareSessionStorage(projectId, userId, workspaceId, sessionId)
    const descriptor = this.active.get(projectId) ?? await this.ensure(projectId, undefined, 'agent')
    // Codex uses time-ordered UUIDv7 ids in current App Server builds. Keep
    // canonical UUID/variant validation while accepting the modern version.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(threadId)) {
      throw new AgentHostError('INVALID_BODY', 'Codex thread id is invalid')
    }
    const payload = `${JSON.stringify({
      version: 1,
      threadId,
      identity: JSON.stringify({ workspaceRoot: '/workspace' }),
      updatedAt: new Date().toISOString(),
    })}\n`
    const destination = `${root}/codex-thread.json`
    if (this.machineDriver.runInMachine && descriptor.backend !== 'docker-container') {
      const encoded = Buffer.from(payload, 'utf8').toString('base64')
      await this.machineDriver.runInMachine(
        descriptor.machineName,
        'sh',
        ['-c', `printf '%s' '${encoded}' | base64 -d > '${destination}.tmp' && chmod 600 '${destination}.tmp' && mv '${destination}.tmp' '${destination}'`],
      )
      return
    }
    const temporary = `${destination}.tmp-${process.pid}`
    await writeFile(temporary, payload, { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, destination)
  }

  /**
   * Establish the Project workspace as the durable source-control boundary.
   *
   * This deliberately happens immediately before the first real agent
   * session, rather than during VM provisioning: the workspace may be seeded
   * by the project creator between provisioning and its first use.  The
   * resulting initial commit is a baseline only; agent edits stay uncommitted
   * so the UI can accurately represent Git's working-tree diff.
   */
  async ensureProjectGitRepository(projectId: string): Promise<void> {
    // The prompt path has already provisioned the runtime. Reuse that live
    // descriptor so first-session setup does not add another health-probe
    // round-trip to a just-created VM.
    const descriptor = this.active.get(projectId) ?? await this.ensure(projectId)
    if (!this.machineDriver.runInMachine) return
    const existing = this.gitInitializations.get(projectId)
    if (existing) return existing

    const task = this.initializeProjectGitRepository(descriptor)
    this.gitInitializations.set(projectId, task)
    try {
      await task
    } catch (error) {
      // Do not cache a failed setup indefinitely: a transient VM command
      // failure should be retried by the next session creation.
      if (this.gitInitializations.get(projectId) === task) this.gitInitializations.delete(projectId)
      throw error
    }
  }

  async listGitVersions(projectId: string): Promise<ProjectGitVersion[]> {
    const descriptor = await this.ensure(projectId)
    if (!this.machineDriver.runInMachine) return []
    // Draft workspaces are intentionally created empty. Version controls can
    // render before the first Agent lease, so establish the same durable Git
    // baseline used by session preparation before asking Git for HEAD.
    await this.ensureProjectGitRepository(projectId)
    const [log, head] = await Promise.all([
      this.machineDriver.runInMachine(descriptor.machineName, 'git', [
        '-C', descriptor.workspacePath,
        'log', '--max-count=100', '--format=%H%x09%h%x09%ct%x09%s',
      ]),
      this.machineDriver.runInMachine(descriptor.machineName, 'git', ['-C', descriptor.workspacePath, 'rev-parse', 'HEAD']),
    ])
    const currentRef = head.stdout.trim()
    return log.stdout.split(/\r?\n/).flatMap((line) => {
      const [ref, shortRef, seconds, ...messageParts] = line.split('\t')
      if (!ref || !/^[0-9a-f]{40}$/i.test(ref) || !/^[0-9a-f]{7,40}$/i.test(shortRef ?? '')) return []
      const timestamp = Number(seconds)
      if (!Number.isSafeInteger(timestamp)) return []
      return [{
        ref,
        shortRef: shortRef!,
        message: messageParts.join('\t').trim() || '未命名版本',
        timestamp: new Date(timestamp * 1000).toISOString(),
        current: ref === currentRef,
      }]
    })
  }

  /**
   * Return a content-derived revision for the project checkout used by the
   * active sandbox Preview targets. This is metadata only: source bytes stay
   * inside the project VM. A missing command runner is a supported read-only
   * configuration and returns null; operational failures remain recoverable
   * errors for callers that need revision-bound writes.
   */
  async getProjectSourceRevision(projectId: string, worktreeRef?: string): Promise<string | null> {
    if (worktreeRef !== undefined) {
      if (!/^[0-9a-f]{40}$/i.test(worktreeRef)) throw new AgentHostError('GIT_REF_INVALID', 'Git preview reference is invalid')
      return this.readProjectSourceRevision(projectId, worktreeRef.toLowerCase())
    }
    const inFlight = this.sourceRevisionProbes.get(projectId)
    if (inFlight) return inFlight

    const probe = this.readProjectSourceRevision(projectId)
    this.sourceRevisionProbes.set(projectId, probe)
    try {
      return await probe
    } finally {
      if (this.sourceRevisionProbes.get(projectId) === probe) this.sourceRevisionProbes.delete(projectId)
    }
  }

  async openGitPreviewVersion(projectId: string, ref: string): Promise<{ version: ProjectGitVersion; targetId: string }> {
    const descriptor = await this.ensure(projectId)
    if (!this.machineDriver.runInMachine) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM command runner is unavailable')
    if (!/^[0-9a-f]{7,40}$/i.test(ref)) throw new AgentHostError('GIT_REF_INVALID', 'Git preview reference is invalid')

    let commit = ''
    try {
      const result = await this.machineDriver.runInMachine(descriptor.machineName, 'git', [
        '-C', descriptor.workspacePath, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`,
      ])
      commit = result.stdout.trim().toLowerCase()
      if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Git returned an invalid commit id')
    } catch (error) {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', `Git 版本无法用于预览：${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    }

    const key = `${projectId}:${commit}`
    const existing = this.gitPreviewOpens.get(key)
    if (existing) return existing
    const task = this.createGitPreviewTarget(descriptor, projectId, commit)
    this.gitPreviewOpens.set(key, task)
    try {
      return await task
    } finally {
      if (this.gitPreviewOpens.get(key) === task) this.gitPreviewOpens.delete(key)
    }
  }

  async bindGitPreviewSession(projectId: string, userId: string, workspaceId: string, sessionId: string, ref: string): Promise<{ ref: string }> {
    this.assertGitPreviewBindingInput(projectId, userId, workspaceId, sessionId, ref)
    const normalizedRef = ref.toLowerCase()
    const bindingPath = this.gitPreviewSessionBindingPath(projectId, sessionId)
    return this.withGitPreviewBindingLock(bindingPath, async () => {
      const existing = await this.readGitPreviewSessionBinding(bindingPath)
      if (existing) {
        this.assertGitPreviewBindingIdentity(existing, projectId, userId, workspaceId, sessionId)
        if (existing.ref !== normalizedRef) {
          throw new AgentHostError('GIT_SESSION_BINDING_CONFLICT', 'This chat is already bound to another Git version')
        }
        await this.resolveGitPreviewSessionWorkspace(projectId, sessionId, normalizedRef)
        return { ref: normalizedRef }
      }

      await this.createGitPreviewSessionWorkspace(projectId, sessionId, normalizedRef)
      const binding: PersistedGitPreviewSessionBinding = {
        version: 1, projectId, userId, workspaceId, sessionId, ref: normalizedRef,
      }
      const temporaryPath = `${bindingPath}.tmp-${process.pid}-${randomBytes(8).toString('hex')}`
      try {
        await mkdir(dirname(bindingPath), { recursive: true, mode: 0o700 })
        await chmod(dirname(bindingPath), 0o700)
        await writeFile(temporaryPath, `${JSON.stringify(binding)}\n`, { mode: 0o600 })
        await rename(temporaryPath, bindingPath)
      } catch (error) {
        await rm(temporaryPath, { force: true }).catch(() => undefined)
        // Keep the detached worktree so an idempotent retry can adopt it. No
        // worker has been started yet, and deleting it here could destroy a
        // concurrent retry's checkout after a transient host filesystem error.
        throw error
      }
      return { ref: normalizedRef }
    })
  }

  async getGitPreviewSessionBinding(projectId: string, userId: string, workspaceId: string, sessionId: string): Promise<ProjectGitPreviewSessionBinding | null> {
    if (!isProjectId(projectId)
      || !SAFE_SESSION_IDENTITY.test(userId)
      || !SAFE_SESSION_IDENTITY.test(workspaceId)
      || !SAFE_SESSION_IDENTITY.test(sessionId)) {
      throw new AgentHostError('INVALID_BODY', 'Git preview session identity is invalid')
    }
    const bindingPath = this.gitPreviewSessionBindingPath(projectId, sessionId)
    const binding = await this.readGitPreviewSessionBinding(bindingPath)
    if (!binding) return null
    if (binding.projectId !== projectId || binding.userId !== userId || binding.workspaceId !== workspaceId || binding.sessionId !== sessionId) return null
    return this.resolveGitPreviewSessionWorkspace(projectId, sessionId, binding.ref)
  }

  private assertGitPreviewBindingInput(projectId: string, userId: string, workspaceId: string, sessionId: string, ref: string): void {
    if (!isProjectId(projectId)
      || !SAFE_SESSION_IDENTITY.test(userId)
      || !SAFE_SESSION_IDENTITY.test(workspaceId)
      || !SAFE_SESSION_IDENTITY.test(sessionId)) {
      throw new AgentHostError('INVALID_BODY', 'Git preview session identity is invalid')
    }
    if (!/^[0-9a-f]{40}$/i.test(ref)) throw new AgentHostError('GIT_REF_INVALID', 'Git preview reference is invalid')
  }

  private gitPreviewSessionBindingPath(projectId: string, sessionId: string): string {
    return resolve(this.stateRoot, 'projects', projectId, 'git-preview-bindings', `${sessionId}.json`)
  }

  private async readGitPreviewSessionBinding(path: string): Promise<PersistedGitPreviewSessionBinding | null> {
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<PersistedGitPreviewSessionBinding>
      if (parsed.version !== 1 || !isProjectId(parsed.projectId)
        || !SAFE_SESSION_IDENTITY.test(parsed.userId ?? '')
        || !SAFE_SESSION_IDENTITY.test(parsed.workspaceId ?? '')
        || !SAFE_SESSION_IDENTITY.test(parsed.sessionId ?? '')
        || !/^[0-9a-f]{40}$/.test(parsed.ref ?? '')) {
        throw new AgentHostError('PROVISIONING_FAILED', 'Persisted Git preview session binding is invalid', { retryable: false })
      }
      return parsed as PersistedGitPreviewSessionBinding
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  private assertGitPreviewBindingIdentity(binding: PersistedGitPreviewSessionBinding, projectId: string, userId: string, workspaceId: string, sessionId: string): void {
    if (binding.projectId !== projectId || binding.userId !== userId || binding.workspaceId !== workspaceId || binding.sessionId !== sessionId) {
      throw new AgentHostError('GIT_SESSION_BINDING_CONFLICT', 'This chat is already bound to a different owner or workspace')
    }
  }

  private async withGitPreviewBindingLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.gitPreviewBindingLocks.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolveLock) => { release = resolveLock })
    const queued = previous.then(() => current)
    this.gitPreviewBindingLocks.set(key, queued)
    try {
      await previous
      return await operation()
    } finally {
      release()
      if (this.gitPreviewBindingLocks.get(key) === queued) this.gitPreviewBindingLocks.delete(key)
    }
  }

  private async createGitPreviewSessionWorkspace(projectId: string, sessionId: string, ref: string): Promise<ProjectGitPreviewSessionBinding> {
    if (!this.machineDriver.runInMachine) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM command runner is unavailable')
    await this.ensureProjectGitRepository(projectId)
    const descriptor = await this.ensure(projectId)
    const worktreeRoot = projectGitPreviewWorktreeRoot(descriptor.workspacePath)
    const sessionsRoot = resolveGuestPath(worktreeRoot, 'sessions')
    const worktreePath = resolveGuestPath(sessionsRoot, sessionId)
    const run = (command: string, args: string[]) => this.machineDriver.runInMachine!(descriptor.machineName, command, args)
    const assertRealDirectory = async (path: string, label: string, allowMissing = false) => {
      await run('test', ['!', '-L', path]).catch(() => {
        throw new AgentHostError('GIT_CHECKOUT_FAILED', `${label} cannot be a symbolic link`)
      })
      if (allowMissing && !await run('test', ['-d', path]).then(() => true, () => false)) return false
      await run('test', ['-d', path]).catch(() => {
        throw new AgentHostError('GIT_CHECKOUT_FAILED', `${label} is unavailable`)
      })
      const realPath = await run('realpath', ['-e', path])
      if (realPath.stdout.trim() !== path) throw new AgentHostError('GIT_CHECKOUT_FAILED', `${label} failed path validation`)
      return true
    }

    const commit = await run('git', ['-C', descriptor.workspacePath, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])
    if (commit.stdout.trim().toLowerCase() !== ref) throw new AgentHostError('GIT_REF_INVALID', 'Git preview reference is not an exact project commit')
    await run('test', ['!', '-L', worktreeRoot]).catch(() => {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', 'Preview worktree directory cannot be a symbolic link')
    })
    await run('mkdir', ['-p', worktreeRoot])
    await run('chmod', ['700', worktreeRoot])
    await assertRealDirectory(worktreeRoot, 'Preview worktree root')
    await run('test', ['!', '-L', sessionsRoot]).catch(() => {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', 'Preview session worktree directory cannot be a symbolic link')
    })
    await run('mkdir', ['-p', sessionsRoot])
    await run('chmod', ['700', sessionsRoot])
    await assertRealDirectory(sessionsRoot, 'Preview session worktree root')

    const exists = await assertRealDirectory(worktreePath, 'Bound Git worktree', true)
    if (exists) {
      const top = await run('git', ['-C', worktreePath, 'rev-parse', '--show-toplevel'])
      const head = await run('git', ['-C', worktreePath, 'rev-parse', '--verify', 'HEAD'])
      if (top.stdout.trim() !== worktreePath || head.stdout.trim().toLowerCase() !== ref) {
        throw new AgentHostError('GIT_SESSION_BINDING_CONFLICT', 'The bound worktree does not match the selected Git version')
      }
    } else {
      await run('git', ['-C', descriptor.workspacePath, 'worktree', 'prune', '--expire', 'now'])
      await run('git', ['-C', descriptor.workspacePath, 'worktree', 'add', '--detach', worktreePath, ref])
      await assertRealDirectory(worktreePath, 'Bound Git worktree')
    }

    const gitMetadataPath = resolveGuestPath(descriptor.workspacePath, '.git')
    await assertRealDirectory(gitMetadataPath, 'Project Git metadata')
    const dependencyPath = resolveGuestPath(descriptor.workspacePath, 'node_modules')
    const hasDependencies = await run('test', ['-d', dependencyPath]).then(() => true, () => false)
    if (hasDependencies) {
      await run('test', ['!', '-L', dependencyPath]).catch(() => {
        throw new AgentHostError('PREVIEW_DEPENDENCIES_UNAVAILABLE', 'Project dependency directory cannot be a symbolic link')
      })
      const realDependencyPath = await run('realpath', ['-e', dependencyPath])
      if (realDependencyPath.stdout.trim() !== dependencyPath) throw new AgentHostError('PREVIEW_DEPENDENCIES_UNAVAILABLE', 'Project dependency directory failed path validation')
      const worktreeDependencies = resolveGuestPath(worktreePath, 'node_modules')
      const worktreeHasDependencies = await run('test', ['-e', worktreeDependencies]).then(() => true, () => false)
      if (!worktreeHasDependencies) await run('ln', ['-s', dependencyPath, worktreeDependencies])
    }

    return {
      ref,
      workspacePath: worktreePath,
      gitMetadataPath,
      codeServerFolder: `/preview-worktrees/sessions/${sessionId}`,
      ...(hasDependencies ? { dependenciesPath: dependencyPath } : {}),
    }
  }

  private async resolveGitPreviewSessionWorkspace(projectId: string, sessionId: string, ref: string): Promise<ProjectGitPreviewSessionBinding> {
    if (!this.machineDriver.runInMachine) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM command runner is unavailable')
    const descriptor = await this.ensure(projectId)
    const worktreeRoot = projectGitPreviewWorktreeRoot(descriptor.workspacePath)
    const sessionsRoot = resolveGuestPath(worktreeRoot, 'sessions')
    const worktreePath = resolveGuestPath(sessionsRoot, sessionId)
    const run = (command: string, args: string[]) => this.machineDriver.runInMachine!(descriptor.machineName, command, args)
    const exists = await run('test', ['-d', worktreePath]).then(() => true, () => false)
    if (!exists) return this.createGitPreviewSessionWorkspace(projectId, sessionId, ref)
    for (const [path, label] of [[worktreeRoot, 'Preview worktree root'], [sessionsRoot, 'Preview session worktree root'], [worktreePath, 'Bound Git worktree']] as const) {
      await run('test', ['!', '-L', path]).catch(() => {
        throw new AgentHostError('GIT_CHECKOUT_FAILED', `${label} cannot be a symbolic link`)
      })
      await run('test', ['-d', path]).catch(() => {
        throw new AgentHostError('GIT_CHECKOUT_FAILED', `${label} is unavailable`)
      })
      const realPath = await run('realpath', ['-e', path])
      if (realPath.stdout.trim() !== path) throw new AgentHostError('GIT_CHECKOUT_FAILED', `${label} failed path validation`)
    }
    const top = await run('git', ['-C', worktreePath, 'rev-parse', '--show-toplevel'])
    if (top.stdout.trim() !== worktreePath) throw new AgentHostError('GIT_CHECKOUT_FAILED', 'Bound Git worktree has an unexpected root')
    const commonDirectory = await run('git', ['-C', worktreePath, 'rev-parse', '--git-common-dir'])
    const rawCommonDirectory = commonDirectory.stdout.trim()
    const gitMetadataPath = rawCommonDirectory.startsWith('/')
      ? resolveGuestPath(rawCommonDirectory)
      : resolveGuestPath(worktreePath, rawCommonDirectory)
    if (gitMetadataPath !== resolveGuestPath(descriptor.workspacePath, '.git')) {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', 'Bound Git worktree is not connected to this Project repository')
    }
    const dependencyPath = resolveGuestPath(descriptor.workspacePath, 'node_modules')
    const dependenciesPath = await run('test', ['-d', dependencyPath]).then(async () => {
      await run('test', ['!', '-L', dependencyPath]).catch(() => {
        throw new AgentHostError('PREVIEW_DEPENDENCIES_UNAVAILABLE', 'Project dependency directory cannot be a symbolic link')
      })
      const realPath = await run('realpath', ['-e', dependencyPath])
      if (realPath.stdout.trim() !== dependencyPath) throw new AgentHostError('PREVIEW_DEPENDENCIES_UNAVAILABLE', 'Project dependency directory failed path validation')
      return dependencyPath
    }, () => undefined)
    return {
      ref,
      workspacePath: worktreePath,
      gitMetadataPath,
      codeServerFolder: `/preview-worktrees/sessions/${sessionId}`,
      ...(dependenciesPath ? { dependenciesPath } : {}),
    }
  }

  private async createGitPreviewTarget(
    descriptor: ProjectRuntimeDescriptor,
    projectId: string,
    commit: string,
  ): Promise<{ version: ProjectGitVersion; targetId: string }> {
    if (!this.machineDriver.runInMachine) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM command runner is unavailable')

    const worktreeRoot = projectGitPreviewWorktreeRoot(descriptor.workspacePath)
    const worktreePath = resolveGuestPath(worktreeRoot, commit)
    await this.machineDriver.runInMachine(descriptor.machineName, 'test', ['!', '-L', worktreeRoot]).catch(() => {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', '预览 worktree 目录不能是符号链接')
    })
    await this.machineDriver.runInMachine(descriptor.machineName, 'mkdir', ['-p', worktreeRoot])
    await this.machineDriver.runInMachine(descriptor.machineName, 'chmod', ['700', worktreeRoot])
    const [workspaceRealPath, worktreeRootRealPath] = await Promise.all([
      this.machineDriver.runInMachine(descriptor.machineName, 'realpath', ['-e', descriptor.workspacePath]),
      this.machineDriver.runInMachine(descriptor.machineName, 'realpath', ['-e', worktreeRoot]),
    ])
    if (workspaceRealPath.stdout.trim() !== resolveGuestPath(descriptor.workspacePath)
      || worktreeRootRealPath.stdout.trim() !== worktreeRoot) {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', '预览 worktree 路径未通过项目目录校验')
    }

    await this.machineDriver.runInMachine(descriptor.machineName, 'test', ['!', '-L', worktreePath]).catch(() => {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', '预览 worktree 不能是符号链接')
    })
    const present = await this.machineDriver.runInMachine(descriptor.machineName, 'test', ['-d', worktreePath]).then(() => true, () => false)
    if (present) {
      const head = await this.machineDriver.runInMachine(descriptor.machineName, 'git', ['-C', worktreePath, 'rev-parse', '--verify', 'HEAD'])
      if (head.stdout.trim().toLowerCase() !== commit) throw new AgentHostError('GIT_CHECKOUT_FAILED', '预览 worktree 与所选版本不一致')
    } else {
      await this.machineDriver.runInMachine(descriptor.machineName, 'git', [
        '-C', descriptor.workspacePath, 'worktree', 'prune', '--expire', 'now',
      ])
      await this.machineDriver.runInMachine(descriptor.machineName, 'git', [
        '-C', descriptor.workspacePath, 'worktree', 'add', '--detach', worktreePath, commit,
      ])
    }
    const worktreeRealPath = await this.machineDriver.runInMachine(descriptor.machineName, 'realpath', ['-e', worktreePath])
    if (worktreeRealPath.stdout.trim() !== worktreePath) {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', '预览 worktree 路径未通过项目目录校验')
    }

    const manifestResult = await this.machineDriver.runInMachine(descriptor.machineName, 'cat', [resolveGuestPath(worktreePath, 'package.json')]).catch(() => null)
    let manifest: { scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> } | null = null
    try {
      const parsed = manifestResult ? JSON.parse(manifestResult.stdout) as typeof manifest : null
      if (parsed && typeof parsed === 'object') manifest = parsed
    } catch {}
    const run = previewRunCommand(manifest)
    if (!run) throw new AgentHostError('PREVIEW_START_COMMAND_UNAVAILABLE', '所选版本没有可识别的 Web 开发脚本，无法启动隔离预览')

    const dependencyPath = resolveGuestPath(descriptor.workspacePath, 'node_modules')

    const listUrl = new URL('/v1/sandboxes', descriptor.opensandboxEndpoint)
    listUrl.searchParams.set('metadata', `openlink.project_id=${projectId}&openlink.preview_ref=${commit}`)
    listUrl.searchParams.set('pageSize', '20')
    const listed = await fetch(listUrl, {
      headers: { 'OPEN-SANDBOX-API-KEY': descriptor.opensandboxApiKey },
      signal: AbortSignal.timeout(5_000),
      cache: 'no-store',
    })
    if (!listed.ok) throw new AgentHostError('PROVISIONING_FAILED', `Could not inspect Git preview runtime (${listed.status})`, { retryable: true })
    const body = await listed.json() as { items?: Array<{ id?: unknown; status?: { state?: unknown } }> }
    const running = (body.items ?? []).find((item) => typeof item.id === 'string' && !/failed|deleted|stopped|terminated|expired/i.test(String(item.status?.state ?? '')))

    const endpoint = new URL(descriptor.opensandboxEndpoint)
    const connectionConfig = new ConnectionConfig({
      domain: endpoint.host,
      protocol: endpoint.protocol === 'https:' ? 'https' : 'http',
      apiKey: descriptor.opensandboxApiKey,
      requestTimeoutSeconds: 120,
      useServerProxy: true,
    })
    let sandbox: Sandbox
    if (typeof running?.id === 'string') {
      sandbox = await Sandbox.connect({ connectionConfig, sandboxId: running.id, readyTimeoutSeconds: 60 })
    } else {
      await this.machineDriver.runInMachine(descriptor.machineName, 'test', ['-d', dependencyPath]).catch(() => {
        throw new AgentHostError('PREVIEW_DEPENDENCIES_UNAVAILABLE', '项目依赖尚未安装。请先在当前项目中安装依赖，再打开 Git 版本预览。', { retryable: true })
      })
      await this.machineDriver.runInMachine(descriptor.machineName, 'test', ['!', '-L', dependencyPath]).catch(() => {
        throw new AgentHostError('PREVIEW_DEPENDENCIES_UNAVAILABLE', '项目依赖目录不能是符号链接。请先在当前项目中安装依赖，再打开 Git 版本预览。', { retryable: true })
      })
      const dependencyRealPath = await this.machineDriver.runInMachine(descriptor.machineName, 'realpath', ['-e', dependencyPath])
      if (dependencyRealPath.stdout.trim() !== dependencyPath) {
        throw new AgentHostError('PREVIEW_DEPENDENCIES_UNAVAILABLE', '项目依赖目录未通过路径校验。请在当前项目中重新安装依赖后重试。', { retryable: true })
      }
      sandbox = await Sandbox.create({
        connectionConfig,
        image: descriptor.agentWorkerImage,
        timeoutSeconds: 86_400,
        metadata: {
          'openlink.project_id': projectId,
          'openlink.preview_ref': commit,
          'openlink.preview_provider': 'worktree',
        },
        networkPolicy: { defaultAction: 'deny', egress: [] },
        volumes: [
          { name: 'workspace', host: { path: worktreePath }, mountPath: '/workspace', readOnly: false },
          { name: 'project-dependencies', host: { path: dependencyPath }, mountPath: '/opt/openlink/project-node-modules', readOnly: true },
        ],
        resource: { cpu: '2', memory: '2Gi' },
        readyTimeoutSeconds: 180,
      })
    }

    try {
      if (typeof running?.id === 'string') await sandbox.renew(86_400).catch(() => undefined)
      await sandbox.commands.run(['sh', '-lc', 'if [ -L /workspace/node_modules ]; then ln -sfnT /opt/openlink/project-node-modules /workspace/node_modules; elif [ ! -e /workspace/node_modules ]; then ln -s /opt/openlink/project-node-modules /workspace/node_modules; fi'], {
        workingDirectory: '/workspace', timeoutSeconds: 15,
      })
      const port = 4173
      const check = await sandbox.commands.run(['curl', '-sS', '-o', '/dev/null', '--max-time', '2', `http://127.0.0.1:${port}/`], {
        workingDirectory: '/workspace', timeoutSeconds: 5,
      }).then(() => true, () => false)
      if (!check) {
        await sandbox.commands.run(run.argv, {
          workingDirectory: '/workspace',
          background: true,
          envs: { HOST: '0.0.0.0', HOSTNAME: '0.0.0.0', PORT: String(port), OPENLINK_PREVIEW_PORT: String(port) },
        })
        await sandbox.commands.run(['sh', '-lc', 'for i in $(seq 1 45); do curl -sS -o /dev/null --max-time 1 http://127.0.0.1:4173/ && exit 0; sleep 1; done; exit 1'], {
          workingDirectory: '/workspace', timeoutSeconds: 50,
        })
      }
    } catch (error) {
      if (typeof running?.id !== 'string') await sandbox.kill().catch(() => undefined)
      throw new AgentHostError('PREVIEW_START_FAILED', `Git 版本预览启动失败：${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    } finally {
      await sandbox.close().catch(() => undefined)
    }

    const version = (await this.listGitVersions(projectId)).find((candidate) => candidate.ref === commit)
    if (!version) throw new AgentHostError('GIT_CHECKOUT_FAILED', '无法读取所选 Git 版本')
    const id = createPreviewTargetId(descriptor.opensandboxApiKey, projectId, sandbox.id, 4173)
    return { version, targetId: id }
  }

  private async readProjectSourceRevision(projectId: string, worktreeRef?: string): Promise<string | null> {
    const descriptor = await this.ensure(projectId)
    if (!this.machineDriver.runInMachine) return null
    try {
      await this.ensureProjectGitRepository(projectId)
      let workspacePath = descriptor.workspacePath
      if (worktreeRef) {
        workspacePath = resolveGuestPath(projectGitPreviewWorktreeRoot(descriptor.workspacePath), worktreeRef)
        await this.machineDriver.runInMachine(descriptor.machineName, 'test', ['!', '-L', workspacePath])
        await this.machineDriver.runInMachine(descriptor.machineName, 'test', ['-d', workspacePath])
        const realPath = await this.machineDriver.runInMachine(descriptor.machineName, 'realpath', ['-e', workspacePath])
        if (realPath.stdout.trim() !== workspacePath) throw new Error('Git preview path did not resolve inside the Project workspace')
      }
      const result = await this.machineDriver.runInMachine(descriptor.machineName, 'bash', [
        '-lc',
        PREVIEW_SOURCE_REVISION_SCRIPT,
        'openlink-preview-source-revision',
        workspacePath,
      ])
      const revision = result.stdout.trim()
      if (!isPreviewSourceRevision(revision)) throw new Error('Source revision response was invalid')
      return revision
    } catch {
      throw new AgentHostError('PREVIEW_REVISION_UNAVAILABLE', 'Project source revision could not be read', { retryable: true })
    }
  }

  /** List real files from the Project VM workspace for prompt `@file` completion. */
  async listWorkspaceFiles(projectId: string): Promise<string[]> {
    const descriptor = await this.ensure(projectId)
    if (!this.machineDriver.runInMachine) return []
    await this.ensureProjectGitRepository(projectId)
    const result = await this.machineDriver.runInMachine(descriptor.machineName, 'git', [
      '-C', descriptor.workspacePath,
      'ls-files', '--cached', '--others', '--exclude-standard', '-z',
    ])
    return result.stdout
      .split('\0')
      .map((path) => path.trim())
      .filter((path) => (
        path.length > 0
        && path.length <= 1_024
        && !path.startsWith('/')
        && !path.split('/').includes('..')
      ))
      .slice(0, 5_000)
  }

  private async initializeProjectGitRepository(descriptor: ProjectRuntimeDescriptor): Promise<void> {
    if (!this.machineDriver.runInMachine) return
    // The command has no interpolated shell data. The generated workspace
    // path is passed as $1 so project metadata can never alter the script.
    const script = [
      'set -eu',
      'workspace="$1"',
      'if ! git -C "$workspace" rev-parse --is-inside-work-tree >/dev/null 2>&1; then',
      '  git -C "$workspace" init --initial-branch=main',
      'fi',
      'git -C "$workspace" config user.name "OpenLink"',
      'git -C "$workspace" config user.email "noreply@openlink.local"',
      'if [ -f "$workspace/.gitignore" ]; then',
      '  grep -Fxq ".openlink/" "$workspace/.gitignore" || printf "\\n# OpenLink runtime metadata\\n.openlink/\\n" >> "$workspace/.gitignore"',
      'elif [ ! -e "$workspace/.gitignore" ]; then',
      '  printf "# OpenLink runtime metadata\\n.openlink/\\n" > "$workspace/.gitignore"',
      'fi',
      'if ! git -C "$workspace" rev-parse --verify HEAD >/dev/null 2>&1; then',
      '  git -C "$workspace" add -A',
      '  git -C "$workspace" commit --allow-empty -m "chore: initialize OpenLink project"',
      'fi',
    ].join('\n')
    await this.machineDriver.runInMachine(descriptor.machineName, 'sh', ['-lc', script, 'openlink-project-git-init', descriptor.workspacePath])
  }

  /**
   * Locate a live development server without exposing the Project VM's
   * network to the web client. OpenSandbox's authenticated in-VM proxy is
   * the only upstream returned to Browser Host.
   */
  async discoverPreviewTarget(projectId: string): Promise<ProjectPreviewTarget | null> {
    return (await this.discoverPreviewTargets(projectId))[0] ?? null
  }

  /**
   * Locate all live development servers across the project's active session
   * sandboxes. The returned URL and headers stay inside Agent Host; callers
   * that face the browser receive only opaque target ids and labels.
   */
  async discoverPreviewTargets(projectId: string, preferredSessionId?: string): Promise<ProjectPreviewTarget[]> {
    const descriptor = await this.ensure(projectId)
    const listUrl = new URL('/v1/sandboxes', descriptor.opensandboxEndpoint)
    listUrl.searchParams.set('metadata', `openlink.project_id=${projectId}`)
    listUrl.searchParams.set('pageSize', '200')
    const headers = { 'OPEN-SANDBOX-API-KEY': descriptor.opensandboxApiKey }
    const listed = await fetch(listUrl, { headers, signal: AbortSignal.timeout(5_000), cache: 'no-store' })
    if (!listed.ok) throw new AgentHostError('PROVISIONING_FAILED', `Could not inspect Project preview services (${listed.status})`, { retryable: true })
    const body = await listed.json() as {
      items?: Array<{
        id?: unknown
        status?: { state?: unknown }
        metadata?: Record<string, unknown>
      }>
    }
    const sandboxes = (body.items ?? [])
      .filter((item) => typeof item.id === 'string' && !/failed|deleted|stopped|terminated|expired/i.test(String(item.status?.state ?? '')))
      .map((item) => ({
        id: item.id as string,
        sessionId: typeof item.metadata?.['openlink.session_id'] === 'string'
          ? item.metadata['openlink.session_id'] as string
          : undefined,
        gitRef: typeof item.metadata?.['openlink.preview_ref'] === 'string'
          && /^[0-9a-f]{40}$/i.test(item.metadata['openlink.preview_ref'] as string)
          ? (item.metadata['openlink.preview_ref'] as string).toLowerCase()
          : undefined,
      }))
      .sort((a, b) => Number(Boolean(b.gitRef)) - Number(Boolean(a.gitRef)))
      .slice(0, 12)
    if (preferredSessionId) {
      sandboxes.sort((a, b) => Number(b.sessionId === preferredSessionId) - Number(a.sessionId === preferredSessionId))
    }
    const configuredPorts = (process.env.OPENLINK_PREVIEW_PORTS || '')
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((port) => Number.isSafeInteger(port) && port > 0 && port <= 65_535)
    const conventionalPorts = [5173, 3000, 3001, 4173, 8080, 8000, 4200, 4321, 8787, 4000]
    const ports = [...new Set([...configuredPorts, ...conventionalPorts])].slice(0, 16)
    const tasks = sandboxes.flatMap((sandbox) => ports.map((port) => ({ sandbox, port })))
    const targets: ProjectPreviewTarget[] = []
    let next = 0
    const probe = async () => {
      while (next < tasks.length) {
        const { sandbox, port } = tasks[next++]!
        const probeUrl = new URL(`/v1/sandboxes/${encodeURIComponent(sandbox.id)}/proxy/${port}/`, descriptor.opensandboxEndpoint)
        try {
          const response = await fetch(probeUrl, { headers, signal: AbortSignal.timeout(1_200), redirect: 'manual', cache: 'no-store' })
          if (response.status < 200 || response.status >= 400) continue
          if (response.body) await response.body.cancel().catch(() => undefined)
          const id = createPreviewTargetId(descriptor.opensandboxApiKey, projectId, sandbox.id, port)
          const gitRef = sandbox.gitRef
          const targetRevision = gitRef ? await this.getProjectSourceRevision(projectId, gitRef).catch(() => null) : null
          targets.push({
            id,
            label: gitRef ? `Git @${gitRef.slice(0, 7)} · :${port}` : `Preview ${id.slice(0, 6)} · :${port}`,
            source: gitRef ? 'worktree' : 'sandbox',
            ...(sandbox.sessionId ? { sessionId: sandbox.sessionId } : {}),
            ...(gitRef ? { gitRef } : {}),
            ...(targetRevision ? { targetRevision } : {}),
            url: `http://host.containers.internal:${descriptor.servicePorts.opensandbox}/v1/sandboxes/${encodeURIComponent(sandbox.id)}/proxy/${port}/`,
            headers,
            port,
            sandboxId: sandbox.id,
            lastSeenAt: new Date().toISOString(),
          })
        } catch {
          // An inactive port is the normal state while the app is starting.
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(24, tasks.length) }, () => probe()))
    return targets.sort((a, b) => {
      const current = preferredSessionId
        ? Number(b.sessionId === preferredSessionId) - Number(a.sessionId === preferredSessionId)
        : 0
      if (current) return current
      const portOrder = (target: ProjectPreviewTarget) => conventionalPorts.includes(target.port) ? conventionalPorts.indexOf(target.port) : 99
      return portOrder(a) - portOrder(b) || a.id.localeCompare(b.id)
    })
  }

  async remove(projectId: string): Promise<void> {
    if (!isProjectId(projectId)) throw new AgentHostError('INVALID_BODY', 'projectId is invalid')
    await this.withLifecycleLock(projectId, async () => {
      const descriptor = this.active.get(projectId)
        ?? (this.pending.get(projectId) ? await this.pending.get(projectId) : undefined)
      if (!descriptor) {
      // A persisted/externally-created VM may still exist after a process
      // restart. Remove it directly, without creating a new runtime first.
      // Deletion through the wrong architecture would delete this mode's
      // machine and then the shared project state while the owning VM may
      // still be running.
      await this.assertPersistedArchitecture(projectId)
      try {
        await this.vmManager.remove(projectId)
      } catch (error) {
        // Deletion is idempotent for a project that never reached runtime
        // provisioning. Preserve real driver failures, but do not turn a
        // missing machine into a failed project delete.
        if (!/not found|does not exist|no such machine/i.test(error instanceof Error ? error.message : String(error))) throw error
      }
      await this.closeForwards(projectId)
      // Runtime secrets are disposable with the VM. Leaving them behind
      // after an Agent Host restart would retain Browser Host and OpenSandbox
      // credentials for a project that no longer exists.
      await rm(resolve(this.stateRoot, 'projects', projectId), { recursive: true, force: true })
      this.portAllocations.delete(projectId)
      this.forgetPreparedSessions(projectId)
        return
      }
      await this.writeStatus({
      projectId: descriptor.projectId,
      backend: descriptor.backend,
      machineName: descriptor.machineName,
      workspacePath: descriptor.workspacePath,
      status: 'deleting',
    })
    await this.persistDescriptorState(descriptor, 'deleting')
    let failure: unknown
    let vmRemoved = false
    let stateRemoved = false
    try {
      await this.serviceDriver.removeServices(this.serviceInput(descriptor))
    } catch (error) {
      failure = error
    }
    // Even if a service container is already broken, the VM must still be
    // removed. Otherwise a failed delete leaves a durable Project VM and its
    // provider credentials behind while the API reports a failure.
    try {
      await this.closeForwards(projectId)
    } catch (error) {
      failure ??= error
    }
    try {
      await this.vmManager.remove(projectId)
      vmRemoved = true
    } catch (error) {
      failure ??= error
    }
    if (vmRemoved) {
      try {
        await rm(resolve(this.stateRoot, 'projects', projectId), { recursive: true, force: true })
        this.active.delete(projectId)
        this.portAllocations.delete(projectId)
        this.forgetPreparedSessions(projectId)
        stateRemoved = true
      } catch (error) {
        failure = error
      }
    }
    if (!stateRemoved) {
      await this.persistDescriptorState(descriptor, 'error', failure).catch((error) => {
        failure ??= error
      })
    }
    await this.writeStatus({
      projectId: descriptor.projectId,
      backend: descriptor.backend,
      machineName: descriptor.machineName,
      workspacePath: descriptor.workspacePath,
      status: failure ? 'error' : 'stopped',
      ...(failure ? { lastError: failure instanceof Error ? failure.message : String(failure) } : {}),
    })
      if (failure) throw failure
    })
  }

  /**
   * Close host-side lifecycle handles. Physical VM shutdown is optional: the
   * application supervisor preserves resident Project VMs across a process
   * restart, while explicit maintenance callers can request the old stop
   * behavior with `{ stopRuntimes: true }`.
   */
  async close(options: ProjectRuntimeCloseOptions = {}): Promise<void> {
    this.closing = true
    await Promise.allSettled([...this.pending.values()])
    const projectIds = [...this.active.keys()]
    if (options.stopRuntimes === false) {
      const results = await Promise.allSettled(projectIds.map((projectId) => this.closeForwards(projectId)))
      for (const result of results) {
        if (result.status === 'rejected') {
          console.error(`OpenLink Project VM tunnel close failed: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
        }
      }
      this.active.clear()
      return
    }
    const results = await Promise.allSettled(projectIds.map((projectId) => this.stop(projectId)))
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error(`OpenLink Project VM shutdown cleanup failed: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
      }
    }
  }

  private async withLifecycleLock<T>(projectId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.lifecycleLocks.get(projectId) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolveRelease) => { release = resolveRelease })
    const queued = previous.then(() => current)
    this.lifecycleLocks.set(projectId, queued)
    try {
      await previous
      return await operation()
    } finally {
      release()
      if (this.lifecycleLocks.get(projectId) === queued) this.lifecycleLocks.delete(projectId)
    }
  }

  private async probeRuntimeHealth(descriptor: ProjectRuntimeDescriptor, scope: 'all' | 'agent' = 'all'): Promise<void> {
    const probes = scope === 'agent' ? this.agentHealthProbes : this.healthProbes
    const inFlight = probes.get(descriptor)
    if (inFlight) return inFlight
    const task = this.assertRuntimeHealthy(descriptor, scope)
    probes.set(descriptor, task)
    try {
      await task
    } finally {
      if (probes.get(descriptor) === task) probes.delete(descriptor)
    }
  }

  private async assertRuntimeHealthy(descriptor: ProjectRuntimeDescriptor, scope: 'all' | 'agent' = 'all'): Promise<void> {
    const checks: Array<[string, string]> = [
      [descriptor.opensandboxEndpoint, '/health'],
      ...(scope === 'all' ? [[descriptor.browserHostEndpoint, '/healthz'], [descriptor.codeServerEndpoint, '/healthz']] as Array<[string, string]> : []),
    ]
    for (const [endpoint, path] of checks) {
      const probe = () => fetch(`${endpoint}${path}`, { signal: AbortSignal.timeout(1_500), cache: 'no-store' })
      const response = await (descriptor.backend === 'qemu-kvm' ? retryQemuForward(probe) : probe())
      if (!response.ok) throw new Error(`${endpoint}${path} returned HTTP ${response.status}`)
      if (response.body) await response.body.cancel().catch(() => undefined)
    }
    if (scope === 'agent') return
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runner) throw new Error('Project VM driver cannot verify Project Supabase')
    const result = await runner(descriptor.machineName, 'sudo', [
      '-n', '/var/lib/openlink/project-supabase-runtime', 'status',
      '--project-id', descriptor.projectId,
      '--workspace', descriptor.workspacePath,
      '--gateway-port', String(descriptor.servicePorts.supabaseGateway),
      '--database-port', String(descriptor.servicePorts.supabaseDatabase),
      '--pooler-port', String(descriptor.servicePorts.supabasePooler),
    ])
    const state = JSON.parse(result.stdout) as Record<string, unknown>
    if (state.status !== 'ready' || state.observedRevision !== descriptor.supabase.revision || state.projectId !== descriptor.projectId) throw new Error('Project Supabase is not ready')
  }

  private async resolveDiskMode(projectId: string, requested?: ProjectVmDiskMode): Promise<ProjectVmDiskMode> {
    const descriptorPath = resolve(this.stateRoot, 'projects', projectId, 'runtime.json')
    try {
      const persisted = JSON.parse(await readFile(descriptorPath, 'utf8')) as Record<string, unknown>
      // Runtimes created before disk-mode governance were all sparse images;
      // migrate that durable state deterministically to `thin`.
      const persistedMode = projectDiskMode(persisted.diskMode) ?? 'thin'
      if (requested && requested !== persistedMode) {
        throw new AgentHostError('PROVISIONING_FAILED', `Project runtime disk mode is immutable (${persistedMode} != ${requested})`)
      }
      return requested ?? persistedMode
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (requested) return requested
    throw new AgentHostError(
      'PROVISIONING_FAILED',
      'Project disk mode is required for initial runtime provisioning',
      { retryable: true },
    )
  }

  private async provision(projectId: string, diskMode: ProjectVmDiskMode): Promise<ProjectRuntimeDescriptor> {
    // Reserve the host-facing pair before creating the VM. A hash-only port
    // scheme can collide as soon as two Projects are provisioned, and a crash
    // between VM creation and service startup would otherwise lose the chosen
    // port. The allocation is durable under the Project state directory and
    // reused when the Agent Host is restarted.
    const ports = await this.allocateProjectPorts(projectId)
    let vm: ProjectVmDescriptor
    try {
      await this.writeStatus({
        projectId,
        backend: this.vmManager.runtimeBackend,
        machineName: this.vmManager.machineName(projectId),
        workspacePath: this.vmManager.workspacePath(projectId),
        status: 'provisioning',
        phase: 'starting_vm',
        diskMode,
      })
      vm = await this.vmManager.ensure(projectId, {
        diskMode,
        servicePorts: [ports.opensandbox, ports.browserHost, ports.codeServer, ports.supabaseGateway, ports.supabaseDatabase, ports.supabasePooler],
        desktopPort: ports.desktop,
        sshPort: this.vmSshPort(ports),
      })
      // A previous stop/rebuild may have retained a tunnel whose close failed.
      // Never overwrite that handle with a fresh pair of tunnels: doing so
      // would make the old SSH processes impossible to reclaim.
      if (this.forwards.get(projectId)?.length) await this.closeForwards(projectId)
    } catch (error) {
      // VM creation/bootstrap can fail before the service lifecycle enters its
      // main try/catch. Stop a partially booted machine and leave an explicit
      // error projection instead of leaking a half-created VM that looks
      // provisionable on the next request.
      const machineName = this.vmManager.machineName(projectId)
      const workspacePath = this.vmManager.workspacePath(projectId)
      await Promise.allSettled([
        this.vmManager.stop(projectId),
        this.closeForwards(projectId),
      ]).then((results) => {
        for (const result of results) {
          if (result.status === 'rejected') {
            console.error(`OpenLink project VM ${projectId} bootstrap cleanup failed: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
          }
        }
      })
      await this.writeStatus({
        projectId,
        backend: this.vmManager.runtimeBackend,
        machineName,
        workspacePath,
        status: 'error',
        phase: 'failed',
        diskMode,
        lastError: error instanceof Error ? error.message : String(error),
      })
      throw new AgentHostError('PROVISIONING_FAILED', `Project VM ${projectId} failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    }
    await this.writeStatus({
      projectId,
      backend: vm.backend,
      machineName: vm.machineName,
      workspacePath: vm.workspacePath,
      status: 'provisioning',
      phase: 'configuring_runtime',
      diskMode,
    })
    let input: ProjectRuntimeServiceInput | undefined
    try {
      const secrets = await this.loadOrCreateSecrets(projectId)
      input = {
        projectId,
        machineName: vm.machineName,
        workspacePath: vm.workspacePath,
        sessionStorageRoot: resolveGuestPath(vm.workspacePath, '.openlink', 'sessions'),
        ...(this.ubuntuDesktopIsoSource ? { ubuntuDesktopIsoSource: this.ubuntuDesktopIsoSource } : {}),
        ports,
        ...secrets,
        browserAllowedOrigins: this.browserAllowedOrigins,
        ...this.images,
        imageArchiveVersions: this.imageArchiveVersions(),
      }
      if (this.machineDriver.runInMachine) {
        await this.machineDriver.runInMachine(vm.machineName, 'mkdir', ['-p', input.sessionStorageRoot])
        await this.machineDriver.runInMachine(vm.machineName, 'chmod', ['700', input.sessionStorageRoot])
      } else {
        // Injectable test drivers may not model a guest shell; production
        // Podman drivers always take the guest-path branch above.
        await mkdir(input.sessionStorageRoot, { recursive: true, mode: 0o700 })
      }
      await this.ensureAgentToolRegistry(vm.machineName)
      const ubuntuDesktopIsoPath = await this.stageUbuntuDesktopIso(input)
      if (ubuntuDesktopIsoPath) input.ubuntuDesktopIsoPath = ubuntuDesktopIsoPath
      await this.writeStatus({ projectId, backend: vm.backend, machineName: vm.machineName, workspacePath: vm.workspacePath, status: 'provisioning', phase: 'starting_project_database', diskMode: vm.diskMode })
      const supabase = await this.ensureProjectSupabase(vm.machineName, projectId, vm.workspacePath, ports)
      await this.writeStatus({ projectId, backend: vm.backend, machineName: vm.machineName, workspacePath: vm.workspacePath, status: 'provisioning', phase: 'starting_agent_services', diskMode: vm.diskMode })
      await this.serviceDriver.ensureServices(input)
      const forwards: ProjectVmPortForward[] = []
      if (this.machineDriver.forwardPort) {
        try {
          await this.writeStatus({ projectId, backend: vm.backend, machineName: vm.machineName, workspacePath: vm.workspacePath, status: 'provisioning', phase: 'connecting_services', diskMode: vm.diskMode })
          forwards.push(await this.machineDriver.forwardPort(vm.machineName, ports.opensandbox, 'opensandbox'))
          forwards.push(await this.machineDriver.forwardPort(vm.machineName, ports.browserHost, 'browserHost'))
          forwards.push(await this.machineDriver.forwardPort(vm.machineName, ports.codeServer, 'codeServer'))
        } catch (error) {
          // Register partial forwards before attempting cleanup. If a tunnel
          // refuses to close, the next provisioning/retry can find and close
          // the same handle instead of allocating another leaked tunnel.
          this.forwards.set(projectId, forwards)
          await this.closeForwards(projectId).catch((cleanupError) => {
            console.error(`OpenLink Project VM port-forward cleanup failed for ${projectId}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`)
          })
          throw error
        }
      }
      this.forwards.set(projectId, forwards)
      const endpointPorts = {
        opensandbox: forwards[0]?.localPort ?? ports.opensandbox,
        browserHost: forwards[1]?.localPort ?? ports.browserHost,
        codeServer: forwards[2]?.localPort ?? ports.codeServer,
      }
      const descriptor: ProjectRuntimeDescriptor = {
        ...vm,
        architecture: this.architecture,
        runtimeConfigRevision: PROJECT_RUNTIME_CONFIG_REVISION,
        status: 'ready',
        servicePorts: ports,
        opensandboxEndpoint: `http://${this.publicHost}:${endpointPorts.opensandbox}`,
        opensandboxApiKey: secrets.opensandboxApiKey,
        browserHostEndpoint: `http://${this.publicHost}:${endpointPorts.browserHost}`,
        browserApiToken: secrets.browserApiToken,
        browserTokenSecret: secrets.browserTokenSecret,
        codeServerEndpoint: `http://${this.publicHost}:${endpointPorts.codeServer}`,
        ...(this.projectDesktop ? { desktopEndpoint: `http://${this.publicHost}:${ports.desktop}` } : {}),
        sessionStorageRoot: input.sessionStorageRoot,
        ...(ubuntuDesktopIsoPath ? { ubuntuDesktopIsoPath } : {}),
        agentWorkerImage: input.agentWorkerImage,
        agentWorkerRevision: input.imageArchiveVersions?.[input.agentWorkerImage],
        agentRpcWorkerImage: input.agentRpcWorkerImage,
        codeServerImage: input.codeServerImage,
        supabase,
        egressMode: this.serviceDriver.supportsEgress === false ? 'disabled' : 'sidecar',
      }
      await this.persistDescriptorState(descriptor, 'ready')
      await this.writeStatus({
        projectId: descriptor.projectId,
        backend: descriptor.backend,
        machineName: descriptor.machineName,
        workspacePath: descriptor.workspacePath,
        status: 'ready',
        phase: 'ready',
        opensandboxEndpoint: descriptor.opensandboxEndpoint,
        browserHostEndpoint: descriptor.browserHostEndpoint,
        diskMode: descriptor.diskMode,
        lastError: null,
      })
      return descriptor
    } catch (error) {
      await this.writeStatus({
        projectId: vm.projectId,
        backend: vm.backend,
        machineName: vm.machineName,
        workspacePath: vm.workspacePath,
        status: 'error',
        phase: 'failed',
        diskMode: vm.diskMode,
        lastError: error instanceof Error ? error.message : String(error),
      })
      const cleanupResults = await Promise.allSettled([
        ...(input ? [this.serviceDriver.removeServices(input)] : []),
        this.closeForwards(projectId),
        this.vmManager.stop(projectId),
      ])
      for (const result of cleanupResults) {
        if (result.status === 'rejected') {
          console.error(`OpenLink project runtime ${projectId} provisioning cleanup failed: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
        }
      }
      const vmStopResult = cleanupResults.at(-1)
      await this.markPersistedRuntimeState(
        projectId,
        vmStopResult?.status === 'fulfilled' ? 'stopped' : 'error',
        error,
      ).catch((markerError) => {
        console.error(`OpenLink project runtime ${projectId} state marker update failed: ${markerError instanceof Error ? markerError.message : String(markerError)}`)
      })
      throw new AgentHostError('PROVISIONING_FAILED', `Project runtime ${projectId} failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    }
  }

  private async writeStatus(update: ProjectRuntimeStatusUpdate): Promise<void> {
    if (!this.statusWriter) return
    try {
      await this.statusWriter.update(update)
    } catch (error) {
      // Runtime availability must not depend on a projection write. Keep the
      // failure visible to the Agent Host operator without exposing secrets or
      // failing a request after the VM has become usable.
      console.error(`OpenLink project runtime status write failed for ${update.projectId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async stageUbuntuDesktopIso(input: ProjectRuntimeServiceInput): Promise<string | undefined> {
    const source = input.ubuntuDesktopIsoSource
    if (!source) return undefined
    await ensureUbuntuDesktopIsoSource(source)
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runner) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM driver cannot stage the Ubuntu Desktop ISO')
    const destination = resolveGuestPath(input.sessionStorageRoot, '.runtime', UBUNTU_DESKTOP_ISO_NAME)
    const directory = resolveGuestPath(input.sessionStorageRoot, '.runtime')
    // One installed golden desktop per Project VM; sessions only materialise
    // thin overlays. Keep the directory durable beside the verified ISO.
    const desktopCacheRoot = resolveGuestPath(directory, 'desktop')
    const checksumMarker = `${destination}.sha256`
    await runner(input.machineName, 'mkdir', ['-p', directory, desktopCacheRoot])

    const marker = await runner(input.machineName, 'cat', [checksumMarker]).then((result) => result.stdout.trim()).catch(() => '')
    const size = await runner(input.machineName, 'stat', ['-c', '%s', destination]).then((result) => result.stdout.trim()).catch(() => '')
    if (marker === UBUNTU_DESKTOP_ISO_SHA256 && size === UBUNTU_DESKTOP_ISO_SIZE) return destination

    const copyToMachine = this.machineDriver.copyToMachine?.bind(this.machineDriver)
    if (!copyToMachine) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM cannot stage the Ubuntu Desktop ISO')
    await runner(input.machineName, 'rm', ['-f', destination, checksumMarker]).catch(() => undefined)
    await copyToMachine(input.machineName, source, destination)
    await runner(input.machineName, 'chmod', ['0644', destination])
    const digest = await runner(input.machineName, 'sha256sum', [destination]).then((result) => result.stdout.trim().split(/\s+/, 1)[0] ?? '')
    if (digest !== UBUNTU_DESKTOP_ISO_SHA256) {
      await runner(input.machineName, 'rm', ['-f', destination, checksumMarker]).catch(() => undefined)
      throw new AgentHostError('PROVISIONING_FAILED', 'The staged Ubuntu Desktop ISO failed Canonical SHA-256 verification', { retryable: true })
    }
    await runner(input.machineName, 'bash', ['-lc', `printf %s ${JSON.stringify(UBUNTU_DESKTOP_ISO_SHA256)} > ${JSON.stringify(checksumMarker)}`])
    return destination
  }

  private async reconcileExistingRuntime(descriptor: ProjectRuntimeDescriptor): Promise<ProjectRuntimeDescriptor> {
    let updated = descriptor
    let changed = false
    const input = this.serviceInput(descriptor)
    if (!descriptor.ubuntuDesktopIsoPath && input.ubuntuDesktopIsoSource) {
      const ubuntuDesktopIsoPath = await this.stageUbuntuDesktopIso(input)
      if (ubuntuDesktopIsoPath) {
        updated = { ...updated, ubuntuDesktopIsoPath }
        changed = true
      }
    }

    const workerRevision = this.imageArchiveVersions()?.[this.images.agentWorkerImage]
    const workerImageChanged = Boolean(workerRevision && workerRevision !== updated.agentWorkerRevision)
    if (workerImageChanged) {
      updated = { ...updated, agentWorkerRevision: workerRevision }
      changed = true
    }
    if (!changed) return descriptor

    // Refresh changed image archives and ISO mounts without replacing healthy
    // Project services. Existing session workloads remain available; lease
    // recovery replaces only workers whose durable image identity is stale.
    await this.serviceDriver.ensureServices(this.serviceInput(updated))
    await this.persistDescriptorState(updated, 'ready')
    return updated
  }

  private serviceInput(descriptor: ProjectRuntimeDescriptor): ProjectRuntimeServiceInput {
    return {
      projectId: descriptor.projectId,
      machineName: descriptor.machineName,
      workspacePath: descriptor.workspacePath,
      sessionStorageRoot: descriptor.sessionStorageRoot,
      ...(this.ubuntuDesktopIsoSource ? { ubuntuDesktopIsoSource: this.ubuntuDesktopIsoSource } : {}),
      ...(descriptor.ubuntuDesktopIsoPath ? { ubuntuDesktopIsoPath: descriptor.ubuntuDesktopIsoPath } : {}),
      ports: descriptor.servicePorts,
      opensandboxApiKey: descriptor.opensandboxApiKey,
      browserApiToken: descriptor.browserApiToken,
      browserTokenSecret: descriptor.browserTokenSecret,
      browserAllowedOrigins: this.browserAllowedOrigins,
      ...this.images,
      imageArchiveVersions: this.imageArchiveVersions(),
    }
  }

  private imageArchiveVersions(): Record<string, string> | undefined {
    const versions = Object.entries(this.images.imageArchives ?? {}).flatMap(([image, archive]) => {
      if (!archive || archive.startsWith('remote:')) return []
      try {
        const metadata = statSync(archive)
        // Local archives are generated atomically by the OpenLink image
        // builder. Size + mtime make a cheap revision marker without hashing
        // multi-gigabyte tarballs on every session. Tracking every image is
        // important: a new Agent Worker image must replace the VM's same-tag
        // image just as a Browser Host update does.
        return [[image, `${metadata.size}:${Math.floor(metadata.mtimeMs)}`] as const]
      } catch {
        return []
      }
    })
    return versions.length ? Object.fromEntries(versions) : undefined
  }

  private vmSshPort(ports: ProjectRuntimeServicePorts): number {
    return port(ports.browserHost + 101, 'Project VM SSH port')
  }

  /**
   * Install the project-scoped CLI registry controller and create its empty
   * layout. It is copied at runtime so the same implementation works in T1/T2
   * Ubuntu VMs and E1 Podman machines without rebuilding a base image.
   */
  private async ensureAgentToolRegistry(machineName: string): Promise<void> {
    const copyToMachine = this.machineDriver.copyToMachine?.bind(this.machineDriver)
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!copyToMachine || !runner) return
    const source = resolve(tmpdir(), `openlink-agent-tool-${process.pid}-${randomBytes(4).toString('hex')}.sh`)
    await writeFile(source, AGENT_TOOL_CLI, { encoding: 'utf8', mode: 0o600 })
    try {
      await copyToMachine(machineName, source, '/tmp/openlink-agent-tool')
      await runner(machineName, 'sudo', ['-n', 'sh', '-c', [
        'set -e',
        'cp /tmp/openlink-agent-tool /usr/local/bin/openlink-agent-tool',
        'chmod 0755 /usr/local/bin/openlink-agent-tool',
        'mkdir -p /var/lib/openlink/agent-tools/bin /var/lib/openlink/agent-tools/tools',
        'chmod 0755 /var/lib/openlink/agent-tools /var/lib/openlink/agent-tools/bin /var/lib/openlink/agent-tools/tools',
        'if [ ! -f /var/lib/openlink/agent-tools/manifest.tsv ]; then : > /var/lib/openlink/agent-tools/manifest.tsv; fi',
        'chmod 0644 /var/lib/openlink/agent-tools/manifest.tsv',
        'rm -f /tmp/openlink-agent-tool',
      ].join('\n')])
    } catch (error) {
      // The registry is an additive capability; a VM without sudo must not be
      // prevented from running its project services. The desktop/session skill
      // remains harmless when the registry is empty.
      console.error(`OpenLink project agent tool registry setup failed for ${machineName}: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      await rm(source, { force: true })
    }
  }

  private async ensureProjectSupabase(machineName: string, projectId: string, workspacePath: string, ports: ProjectRuntimeServicePorts): Promise<ProjectRuntimeDescriptor['supabase']> {
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runner) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM driver cannot initialize Project Supabase')
    // The Golden Disk's OCI image may contain an older version of the Project
    // Supabase runtime controller.  Sync the working-tree controller and
    // bundle verifier into the VM's writable /var/lib/openlink so the latest
    // fixes (interpolate, proxy clearing, SELinux, ANON_KEY, etc.) are always
    // applied without requiring a full OCI image rebuild.
    if (this.machineDriver.copyToMachine) {
      // Agent Host is launched with its own package directory as cwd.  Use
      // the repository root supplied by the lifecycle supervisor so this
      // update never resolves to the non-existent
      // `services/agent-host/services/agent-host/...` path.
      const workspaceRoot = resolve(process.env.OPENLINK_AGENT_RELEASE_ROOT?.trim() || process.env.OPENLINK_AGENT_WORKSPACE_ROOT?.trim() || process.cwd())
      const controllerSrc = resolve(workspaceRoot, 'services/agent-host/project-supabase-runtime.mjs')
      const bundleSrc = resolve(workspaceRoot, 'scripts/lib/project-supabase-bundle.mjs')
      try {
        await this.machineDriver.copyToMachine(machineName, controllerSrc, '/tmp/project-supabase-runtime.mjs')
        await this.machineDriver.copyToMachine(machineName, bundleSrc, '/tmp/project-supabase-bundle.mjs')
        let seedInstall = ''
        if (this.projectSupabaseSeed) {
          // The T1 base bakes the verified images and runtime configuration
          // into read-only /usr/lib, but the release attestation is host
          // controlled so it can be rotated independently of the base disk.
          // Fail before bootstrapping containers when an operator configured a
          // seed that is missing or unreadable.
          try {
            await access(this.projectSupabaseSeed)
          } catch {
            throw new AgentHostError('PROVISIONING_FAILED', `Project Supabase seed is not readable: ${this.projectSupabaseSeed}`, { retryable: true })
          }
          await this.machineDriver.copyToMachine(machineName, this.projectSupabaseSeed, '/tmp/project-supabase-seed.json')
          seedInstall = ' && mkdir -p /var/lib/openlink/project-supabase && cp /tmp/project-supabase-seed.json /var/lib/openlink/project-supabase/seed.json && chmod 0600 /var/lib/openlink/project-supabase/seed.json'
        }
        await runner(machineName, 'sudo', ['-n', 'sh', '-c', `mkdir -p /var/lib/openlink && cp /tmp/project-supabase-runtime.mjs /var/lib/openlink/project-supabase-runtime && cp /tmp/project-supabase-bundle.mjs /var/lib/openlink/project-supabase-bundle.mjs && chmod 0755 /var/lib/openlink/project-supabase-runtime${seedInstall}`])
      } catch (error) {
        throw new AgentHostError(
          'PROVISIONING_FAILED',
          `Unable to synchronize the Project Supabase runtime controller: ${error instanceof Error ? error.message : String(error)}`,
          { retryable: true },
        )
      }
    }
    const result = await runner(machineName, 'sudo', [
      '-n', '/var/lib/openlink/project-supabase-runtime', 'ensure',
      '--project-id', projectId,
      '--workspace', workspacePath,
      '--gateway-port', String(ports.supabaseGateway),
      '--database-port', String(ports.supabaseDatabase),
      '--pooler-port', String(ports.supabasePooler),
    ])
    let value: unknown
    try { value = JSON.parse(result.stdout) } catch { throw new AgentHostError('PROVISIONING_FAILED', 'Project Supabase controller returned invalid JSON', { retryable: true }) }
    if (!value || typeof value !== 'object') throw new AgentHostError('PROVISIONING_FAILED', 'Project Supabase controller returned an invalid descriptor', { retryable: true })
    const descriptor = value as Record<string, unknown>
    if (descriptor.projectId !== projectId
      || typeof descriptor.url !== 'string'
      || descriptor.url !== `http://127.0.0.1:${ports.supabaseGateway}`
      || typeof descriptor.publishableKey !== 'string'
      || !descriptor.publishableKey.startsWith('sb_publishable_')
      || typeof descriptor.anonKey !== 'string'
      || descriptor.anonKey.split('.').length !== 3
      || typeof descriptor.revision !== 'string') {
      throw new AgentHostError('PROVISIONING_FAILED', 'Project Supabase controller descriptor failed validation', { retryable: true })
    }
    return descriptor as ProjectRuntimeDescriptor['supabase']
  }

  private async stopProjectSupabase(machineName: string, projectId: string, workspacePath: string, ports: ProjectRuntimeServicePorts): Promise<void> {
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runner) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM driver cannot stop Project Supabase')
    await runner(machineName, 'sudo', [
      '-n', '/var/lib/openlink/project-supabase-runtime', 'stop',
      '--project-id', projectId,
      '--workspace', workspacePath,
      '--gateway-port', String(ports.supabaseGateway),
      '--database-port', String(ports.supabaseDatabase),
      '--pooler-port', String(ports.supabasePooler),
    ])
  }

  private async closeForwards(projectId: string): Promise<void> {
    const forwards = this.forwards.get(projectId) ?? []
    if (!forwards.length) {
      this.forwards.delete(projectId)
      return
    }
    const results = await Promise.allSettled(forwards.map((forward) => forward.close()))
    const failedForwards = forwards.filter((_forward, index) => results[index]?.status === 'rejected')
    if (failedForwards.length) this.forwards.set(projectId, failedForwards)
    else this.forwards.delete(projectId)
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error(`OpenLink Project VM port-forward cleanup failed for ${projectId}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
      }
    }
    if (failedForwards.length) {
      throw new AggregateError(
        results.filter((result): result is PromiseRejectedResult => result.status === 'rejected').map((result) => result.reason),
        `Project VM port-forward cleanup failed for ${projectId}`,
      )
    }
  }

  private async persistDescriptorState(
    descriptor: ProjectRuntimeDescriptor,
    status: 'ready' | 'stopped' | 'error' | 'deleting',
    error?: unknown,
  ): Promise<void> {
    // Keep durable VM identity and public control endpoints together. Runtime
    // credentials remain in the separate 0600 runtime-secrets.json file.
    // Archive revisions let the next Agent Host distinguish a still-valid
    // resident service set from one built from replaced images.
    const imageRevisions = this.imageArchiveVersions()
    await writeFile(resolve(this.stateRoot, 'projects', descriptor.projectId, 'runtime.json'), `${JSON.stringify({
      projectId: descriptor.projectId,
      machineName: descriptor.machineName,
      workspacePath: descriptor.workspacePath,
      architecture: descriptor.architecture ?? this.architecture,
      runtimeConfigRevision: descriptor.runtimeConfigRevision ?? PROJECT_RUNTIME_CONFIG_REVISION,
      backend: descriptor.backend,
      diskMode: descriptor.diskMode,
      status,
      servicePorts: descriptor.servicePorts,
      opensandboxEndpoint: descriptor.opensandboxEndpoint,
      browserHostEndpoint: descriptor.browserHostEndpoint,
      codeServerEndpoint: descriptor.codeServerEndpoint,
      ...(descriptor.desktopEndpoint ? { desktopEndpoint: descriptor.desktopEndpoint } : {}),
      sessionStorageRoot: descriptor.sessionStorageRoot,
      ...(descriptor.ubuntuDesktopIsoPath ? { ubuntuDesktopIsoPath: descriptor.ubuntuDesktopIsoPath } : {}),
      agentWorkerImage: descriptor.agentWorkerImage,
      agentWorkerRevision: descriptor.agentWorkerRevision,
      agentRpcWorkerImage: descriptor.agentRpcWorkerImage,
      codeServerImage: descriptor.codeServerImage,
      ...(imageRevisions ? { imageRevisions } : {}),
      supabase: descriptor.supabase,
      egressMode: descriptor.egressMode,
      ...(error ? { lastError: error instanceof Error ? error.message : String(error) } : {}),
    })}\n`, { mode: 0o600 })
  }

  private async markPersistedRuntimeState(
    projectId: string,
    status: 'stopped' | 'error',
    error?: unknown,
  ): Promise<void> {
    const path = resolve(this.stateRoot, 'projects', projectId, 'runtime.json')
    const current = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    await writeFile(path, `${JSON.stringify({
      ...current,
      status,
      ...(error ? { lastError: error instanceof Error ? error.message : String(error) } : {}),
    })}\n`, { mode: 0o600 })
  }

  private async allocateProjectPorts(projectId: string): Promise<ProjectRuntimeServicePorts> {
    const previous = this.portAllocationLock
    let release!: () => void
    const current = new Promise<void>((resolveRelease) => { release = resolveRelease })
    this.portAllocationLock = previous.then(() => current)
    await previous
    try {
      const inMemory = this.portAllocations.get(projectId)
      // A running Project VM binds its own published ports on loopback. The
      // availability probe must not treat those as foreign collisions and
      // move a durable project to a new port set, which would force a VM
      // restart and invalidate every endpoint already handed to clients.
      const machineRunning = await this.isProjectMachineRunning(projectId)
      if (inMemory && (machineRunning || await this.areHostPortsAvailable(inMemory))) return inMemory
      if (inMemory) this.portAllocations.delete(projectId)
      const persisted = await this.readPersistedProjectPorts(projectId)
      if (persisted && (machineRunning || await this.areHostPortsAvailable(persisted))) {
        this.portAllocations.set(projectId, persisted)
        return persisted
      }

      const used = await this.readUsedProjectPorts(projectId)
      // A host can reserve large blocks inside the preferred window (WSL and
      // container runtimes commonly reserve a few thousand ephemeral ports).
      // The service offsets span several windows, so one reserved band can make
      // every block in the preferred window unusable. Fall through to other
      // safe windows before declaring the project port space exhausted.
      const highestOffset = Math.max(
        this.opensandboxPortOffset,
        this.browserPortOffset + 101,
        this.codeServerPortOffset,
        this.supabaseGatewayPortOffset,
        this.supabaseDatabasePortOffset,
        this.supabasePoolerPortOffset,
        this.desktopPortOffset,
      )
      const bases = [...new Set([
        this.projectPortBase,
        50_000,
        45_000,
        40_000,
        35_000,
        30_000,
        25_000,
        20_000,
      ])].filter((base) => base >= 1_024 && base + this.projectPortRangeSize - 1 + highestOffset <= 65_000)
      for (const base of bases) {
        for (let offset = 0; offset < this.projectPortRangeSize; offset += 1) {
          const openSandbox = base + offset + this.opensandboxPortOffset
          const browserHost = openSandbox - this.opensandboxPortOffset + this.browserPortOffset
          const codeServer = openSandbox - this.opensandboxPortOffset + this.codeServerPortOffset
          const supabaseGateway = openSandbox - this.opensandboxPortOffset + this.supabaseGatewayPortOffset
          const supabaseDatabase = openSandbox - this.opensandboxPortOffset + this.supabaseDatabasePortOffset
          const supabasePooler = openSandbox - this.opensandboxPortOffset + this.supabasePoolerPortOffset
          const desktop = openSandbox - this.opensandboxPortOffset + this.desktopPortOffset
          const sshPort = browserHost + 101
          const candidates = [openSandbox, browserHost, codeServer, supabaseGateway, supabaseDatabase, supabasePooler, desktop, sshPort]
          if (candidates.some((candidate) => !Number.isSafeInteger(candidate) || candidate < 1_024 || candidate > 65_000 || used.has(candidate))) continue
          if (new Set(candidates).size !== candidates.length) continue
          const allocation: ProjectRuntimeServicePorts = { opensandbox: openSandbox, browserHost, codeServer, supabaseGateway, supabaseDatabase, supabasePooler, desktop }
          if (!await this.areHostPortsAvailable(allocation)) continue
          await this.persistProjectPorts(projectId, allocation)
          this.portAllocations.set(projectId, allocation)
          return allocation
        }
      }
      throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project runtime port range is exhausted', { retryable: true })
    } finally {
      release()
    }
  }

  private async areHostPortsAvailable(ports: ProjectRuntimeServicePorts): Promise<boolean> {
    // The Project VM also publishes SSH on `browserHost + 101`. A block whose
    // service ports are free can still fail at VM start when that derived port
    // belongs to another process or a host-reserved range, so the allocator
    // must probe it too.
    const candidates = [...new Set([...Object.values(ports), ports.browserHost + 101])]
    for (const candidate of candidates) {
      if (!await this.hostPortAvailable(candidate)) return false
    }
    return true
  }

  private async readPersistedProjectPorts(projectId: string): Promise<ProjectRuntimeServicePorts | undefined> {
    try {
      const value = JSON.parse(await readFile(resolve(this.stateRoot, 'projects', projectId, 'ports.json'), 'utf8')) as Partial<PersistedProjectPorts>
      const opensandbox = value.opensandbox
      const browserHost = value.browserHost
      if (value.projectId !== projectId || typeof opensandbox !== 'number' || typeof browserHost !== 'number') return undefined
      const codeServer = typeof value.codeServer === 'number'
        ? value.codeServer
        // Project VMs created before the editor service receive a stable
        // deterministic third port during the upgrade; their existing
        // OpenSandbox, Browser Host, and SSH mappings remain unchanged.
        : opensandbox - this.opensandboxPortOffset + this.codeServerPortOffset
      const supabaseGateway = typeof value.supabaseGateway === 'number' ? value.supabaseGateway : opensandbox - this.opensandboxPortOffset + this.supabaseGatewayPortOffset
      const supabaseDatabase = typeof value.supabaseDatabase === 'number' ? value.supabaseDatabase : opensandbox - this.opensandboxPortOffset + this.supabaseDatabasePortOffset
      const supabasePooler = typeof value.supabasePooler === 'number' ? value.supabasePooler : opensandbox - this.opensandboxPortOffset + this.supabasePoolerPortOffset
      const desktop = typeof value.desktop === 'number' ? value.desktop : opensandbox - this.opensandboxPortOffset + this.desktopPortOffset
      if (this.isValidPortSet(opensandbox, browserHost, codeServer, supabaseGateway, supabaseDatabase, supabasePooler, desktop)) {
        const ports = { opensandbox, browserHost, codeServer, supabaseGateway, supabaseDatabase, supabasePooler, desktop }
        if (value.codeServer !== codeServer || value.supabaseGateway !== supabaseGateway || value.supabaseDatabase !== supabaseDatabase || value.supabasePooler !== supabasePooler || value.desktop !== desktop) await this.persistProjectPorts(projectId, ports)
        return ports
      }
    } catch {}
    return undefined
  }

  private async isProjectMachineRunning(projectId: string): Promise<boolean> {
    if (!this.machineDriver.isMachineRunning) return false
    try {
      return await this.machineDriver.isMachineRunning(this.vmManager.machineName(projectId))
    } catch {
      return false
    }
  }

  /**
   * A project's durable VM belongs to exactly one architecture. Starting the
   * other mode against the same project must not silently create a second VM
   * on the same host ports, overwrite the other runtime descriptor, or leave
   * the first VM orphaned. Require an explicit removal through the owning
   * architecture instead.
   */
  private async assertPersistedArchitecture(projectId: string): Promise<void> {
    const recorded = await this.readPersistedRuntimeArchitecture(projectId)
    if (recorded && recorded !== this.architecture) {
      throw new AgentHostError(
        'PROVISIONING_FAILED',
        `Project ${projectId} is recorded for ${recorded}, but this Agent Host runs ${this.architecture}. Stop and remove the project runtime under ${recorded}, or use a different project, before switching architectures.`,
        { retryable: false },
      )
    }
  }

  private async readPersistedRuntimeArchitecture(projectId: string): Promise<ProjectRuntimeArchitecture | undefined> {
    try {
      const persisted = JSON.parse(await readFile(resolve(this.stateRoot, 'projects', projectId, 'runtime.json'), 'utf8')) as Record<string, unknown>
      if (typeof persisted.backend !== 'string') return undefined
      return projectRuntimeArchitecture(persisted.backend, persisted.architecture)
    } catch {
      return undefined
    }
  }

  private async readUsedProjectPorts(excludeProjectId: string): Promise<Set<number>> {
    const used = new Set<number>()
    const root = resolve(this.stateRoot, 'projects')
    for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || entry.name === excludeProjectId || !isProjectId(entry.name)) continue
      const allocation = await this.readPersistedProjectPorts(entry.name)
      if (allocation) {
        used.add(allocation.opensandbox)
        used.add(allocation.browserHost)
        used.add(allocation.codeServer)
        used.add(allocation.supabaseGateway)
        used.add(allocation.supabaseDatabase)
        used.add(allocation.supabasePooler)
        used.add(allocation.desktop)
        used.add(allocation.browserHost + 101)
        continue
      }
      // Older runtime descriptors did not persist the guest service ports.
      // Recover their endpoint ports where possible so an upgrade cannot
      // silently bind a second Project VM to the same host port.
      try {
        const descriptor = JSON.parse(await readFile(resolve(root, entry.name, 'runtime.json'), 'utf8')) as Record<string, unknown>
        for (const endpoint of [descriptor.opensandboxEndpoint, descriptor.browserHostEndpoint]) {
          if (typeof endpoint !== 'string') continue
          const parsed = new URL(endpoint)
          const value = Number(parsed.port)
          if (Number.isSafeInteger(value) && value > 0) used.add(value)
        }
      } catch {}
    }
    return used
  }

  private isValidPortSet(opensandbox: unknown, browserHost: unknown, codeServer: unknown, supabaseGateway: unknown, supabaseDatabase: unknown, supabasePooler: unknown, desktop: unknown): boolean {
    const values = [opensandbox, browserHost, codeServer, supabaseGateway, supabaseDatabase, supabasePooler, desktop]
    if (values.some((value) => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1_024 || value > 65_000)) return false
    return new Set([...values, (browserHost as number) + 101]).size === values.length + 1
      && (browserHost as number) + 101 <= 65_000
  }

  private async persistProjectPorts(projectId: string, ports: ProjectRuntimeServicePorts): Promise<void> {
    const directory = resolve(this.stateRoot, 'projects', projectId)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const path = resolve(directory, 'ports.json')
    const temporary = `${path}.tmp-${process.pid}-${Date.now()}`
    const value: PersistedProjectPorts = { projectId, ...ports, allocatedAt: new Date().toISOString() }
    await writeFile(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 })
    await rename(temporary, path)
  }

  private async loadOrCreateSecrets(projectId: string): Promise<PersistedRuntimeSecrets> {
    const path = resolve(this.stateRoot, 'projects', projectId, 'runtime-secrets.json')
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<PersistedRuntimeSecrets>
      if (parsed.opensandboxApiKey && parsed.browserApiToken && parsed.browserTokenSecret) return parsed as PersistedRuntimeSecrets
    } catch {}
    const secrets: PersistedRuntimeSecrets = {
      opensandboxApiKey: randomSecret(),
      browserApiToken: randomSecret(),
      browserTokenSecret: randomSecret(),
    }
    await mkdir(resolve(this.stateRoot, 'projects', projectId), { recursive: true, mode: 0o700 })
    await writeFile(path, `${JSON.stringify(secrets)}\n`, { mode: 0o600 })
    return secrets
  }
}

/** Podman-backed project runtime service lifecycle. */
export class PodmanProjectRuntimeServiceDriver implements ProjectRuntimeServiceDriver {
  private readonly rootful: boolean
  private readonly engine: 'podman' | 'docker'
  private readonly engineSocketPath: string
  private readonly publishAddress: string
  readonly supportsEgress: boolean

  constructor(
    private readonly machineDriver: ProjectVmMachineDriver,
    options: PodmanProjectRuntimeServiceDriverOptions = {},
  ) {
    // Rootful here means rootful *inside the Project VM*. The VM remains the
    // hard host boundary, while rootful Podman is required for OpenSandbox's
    // egress sidecars to install their nftables/NET_ADMIN policy.
    this.rootful = options.rootful ?? true
    this.engine = options.engine ?? 'podman'
    this.engineSocketPath = options.engineSocketPath ?? (this.engine === 'docker' ? '/var/run/docker.sock' : '/run/podman/podman.sock')
    this.publishAddress = options.publishAddress?.trim() || '127.0.0.1'
    if (!/^[A-Za-z0-9.:[\]-]+$/.test(this.publishAddress)) {
      throw new AgentHostError('INVALID_BODY', 'Project runtime publish address is invalid')
    }
    this.supportsEgress = this.rootful
  }

  async ensureServices(input: ProjectRuntimeServiceInput): Promise<void> {
    const runInMachine = this.requireRunner()
    const network = `openlink-project-${input.projectId.replaceAll('-', '').slice(0, 16)}`
    await this.prepareRootlessWorkspace(runInMachine, input.machineName, input.workspacePath)
    const previewWorktreeRoot = projectGitPreviewWorktreeRoot(input.workspacePath)
    await runInMachine(input.machineName, 'test', ['!', '-L', previewWorktreeRoot]).catch(() => {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', 'Preview worktree directory cannot be a symbolic link')
    })
    await runInMachine(input.machineName, 'mkdir', ['-p', previewWorktreeRoot])
    await runInMachine(input.machineName, 'chmod', ['700', previewWorktreeRoot])
    const previewWorktreeRealPath = await runInMachine(input.machineName, 'realpath', ['-e', previewWorktreeRoot])
    if (previewWorktreeRealPath.stdout.trim() !== previewWorktreeRoot) {
      throw new AgentHostError('GIT_CHECKOUT_FAILED', 'Preview worktree directory failed path validation')
    }
    await this.ensureImages(input)
    await this.ensureNetwork(runInMachine, input.machineName, network)
    const podmanSocketPath = await this.ensurePodmanSocket(runInMachine, input.machineName)
    const kvmDeviceAvailable = Boolean(input.ubuntuDesktopIsoPath)
      && await runInMachine(input.machineName, 'test', ['-c', '/dev/kvm']).then(() => true).catch(() => false)
    const openSandboxConfig = this.openSandboxConfig(input)
    await this.writeOpenSandboxConfig(runInMachine, input, openSandboxConfig)
    // The control plane stores its registry in the Project workspace. Keep
    // session workloads across both ordinary health checks and a control-plane
    // container replacement so the replacement can adopt the same durable
    // registry. A stale individual lease is reclaimed by Agent recovery; a
    // service image/config refresh must not cold-start every active Agent.
    await this.ensureContainer(runInMachine, input.machineName, {
      name: `${network}-opensandbox`,
      image: input.opensandboxImage,
      port: input.ports.opensandbox,
      containerPort: 43122,
      // Workloads created by OpenSandbox use the engine's default bridge.
      // The control plane must share it for server-side endpoint proxying;
      // the Browser Host remains on the project network below.
      network: 'bridge',
      env: {
        OPENSANDBOX_SERVER_API_KEY: input.opensandboxApiKey,
        OPENLINK_PROJECT_ID: input.projectId,
        OPENLINK_PROJECT_WORKSPACE: input.workspacePath,
        OPENLINK_OPENSANDBOX_EXECD_IMAGE: input.execdImage,
        OPENLINK_OPENSANDBOX_EGRESS_IMAGE: input.egressImage,
        // The OpenSandbox image runs as an unprivileged Python process in
        // some releases. Passing the non-secret config through an environment
        // variable and materialising it inside the container avoids SELinux
        // denial on a single-file bind mount from Fedora CoreOS.
        OPENLINK_OPENSANDBOX_CONFIG_B64: Buffer.from(openSandboxConfig, 'utf8').toString('base64'),
        SANDBOX_CONFIG_PATH: '/tmp/openlink/opensandbox.toml',
        DOCKER_HOST: 'unix:///var/run/docker.sock',
        // The development host exports a Surge/HTTP proxy. OpenSandbox's
        // internal server-proxy requests target bridge IPs and must never be
        // sent through that external proxy (it turns a local health check
        // into a 503 HTML response). Session workers receive their own
        // provider networking policy separately.
        HTTP_PROXY: '',
        HTTPS_PROXY: '',
        ALL_PROXY: '',
        http_proxy: '',
        https_proxy: '',
        all_proxy: '',
        NO_PROXY: '*',
        no_proxy: '*',
      },
      volumes: [
        // Project VM guests may enforce SELinux labels on bind mounts. Keep
        // each service's view private to this Project while preserving the
        // guest filesystem boundary.
        // Do not use Podman's `:Z` relabel mode on the project workspace.
        // This directory contains durable session trees created by previous
        // rootless user namespaces; recursive relabeling walks those trees
        // and fails on entries owned by an old subordinate UID. The service
        // container already runs with SELinux labeling disabled, so a plain
        // bind mount keeps the VM boundary without mutating the workspace.
        `${input.workspacePath}:/workspace:rw`,
        // Do not relabel the Podman API socket. SELinux's `:Z` relabeling
        // changes the socket context and causes the rootless Podman service
        // to reject connects even when the numeric owner is correct.
        `${podmanSocketPath}:/var/run/docker.sock:rw`,
      ],
      ...(kvmDeviceAvailable ? { devices: ['/dev/kvm:/dev/kvm:rwm'] } : {}),
      // Project VMs use rootless Podman. UID 0 inside a rootless container is
      // mapped to the guest's unprivileged Podman user, so it can open the
      // 0660 socket while never becoming host root. Passing the guest UID
      // directly would be remapped into the subordinate UID range and lose
      // access to the socket.
      user: '0:0',
      securityOpts: ['label=disable'],
      entrypoint: ['/bin/sh'],
      command: ['-lc', 'set -eu; mkdir -p "$(dirname "$SANDBOX_CONFIG_PATH")"; printf %s "$OPENLINK_OPENSANDBOX_CONFIG_B64" | base64 -d > "$SANDBOX_CONFIG_PATH"; exec /app/.venv/bin/opensandbox-server --config "$SANDBOX_CONFIG_PATH"'],
    })
    await this.ensureContainer(runInMachine, input.machineName, {
      name: `${network}-browser`,
      image: input.browserHostImage,
      port: input.ports.browserHost,
      containerPort: 43120,
      network,
      env: {
        OPENLINK_BROWSER_API_TOKEN: input.browserApiToken,
        OPENLINK_BROWSER_TOKEN_SECRET: input.browserTokenSecret,
        OPENLINK_BROWSER_ALLOWED_ORIGINS: input.browserAllowedOrigins,
        OPENLINK_BROWSER_PUBLIC_URL: `http://127.0.0.1:${input.ports.browserHost}`,
        OPENLINK_BROWSER_HOST: '0.0.0.0',
        OPENLINK_BROWSER_PORT: '43120',
        OPENLINK_BROWSER_STORAGE_ROOT: '/workspace/.openlink/browser',
        OPENLINK_CHROME_EXECUTABLE: '/usr/bin/chromium',
        // Debian Chromium starts its crashpad helper before Playwright's
        // profile directory is applied.  The image's application directory
        // is not writable by the keep-id service user, so Chromium cannot
        // create its crashpad database there and exits with
        // `chrome_crashpad_handler: --database is required`.  Keep all
        // browser-owned config/cache state inside the project workspace,
        // whose ownership is the same keep-id user as this container.
        HOME: '/workspace',
        XDG_CONFIG_HOME: '/workspace/.openlink/browser/config',
        XDG_CACHE_HOME: '/workspace/.openlink/browser/cache',
      },
      volumes: [`${input.workspacePath}:/workspace:rw`],
      // The project workspace is intentionally not recursively relabeled;
      // disable the container SELinux label for this VM-local bind mount just
      // like the OpenSandbox control plane above.
      securityOpts: ['label=disable'],
      // The Browser Host writes persistent Chromium profiles below the
      // project workspace. Rootless Podman otherwise maps container root to
      // a subordinate UID which cannot traverse the 0700 project directory.
      // Keep the mapping tied to the Project VM owner instead of weakening
      // the workspace permissions.
      ...(!this.rootful ? { usernsMode: 'keep-id' } : {}),
    })
    const workspaceUid = (await runInMachine(input.machineName, 'id', ['-u'])).stdout.trim()
    const workspaceGid = (await runInMachine(input.machineName, 'id', ['-g'])).stdout.trim()
    if (!/^\d+$/.test(workspaceUid) || !/^\d+$/.test(workspaceGid)) {
      throw new AgentHostError('PROVISIONING_FAILED', 'Project VM returned an invalid workspace owner')
    }
    await this.ensureContainer(runInMachine, input.machineName, {
      name: `${network}-code-server`,
      image: input.codeServerImage,
      port: input.ports.codeServer,
      containerPort: 43140,
      network,
      env: {
        HOME: '/workspace',
        USER: 'openlink',
        XDG_CONFIG_HOME: '/workspace/.openlink/code-server/config',
        XDG_CACHE_HOME: '/workspace/.openlink/code-server/cache',
      },
      volumes: [
        `${input.workspacePath}:/workspace:rw`,
        `${previewWorktreeRoot}:/preview-worktrees:rw`,
        // Git worktrees keep their private index and HEAD under the common
        // repository's .git/worktrees directory. Mount the same project path
        // so code-server can resolve the worktree's .git pointer file.
        `${input.workspacePath}:${input.workspacePath}:rw`,
      ],
      // The Project VM is the isolation boundary. Keep the service confined to
      // the VM owner's uid/gid so the editor can write the same workspace as
      // the project tooling without running as container root.
      user: `${workspaceUid}:${workspaceGid}`,
      securityOpts: ['label=disable'],
      ...(!this.rootful ? { usernsMode: 'keep-id' } : {}),
    })
    await this.ensureSessionRestartPolicies(runInMachine, input.machineName)
    // The three control-plane containers start together. Waiting for them
    // sequentially made a cold Project VM pay the sum of their startup times
    // even when all three were healthy. Probe them concurrently and only
    // attach service logs to the probes that actually failed.
    const probes = [
      { label: 'OpenSandbox', port: input.ports.opensandbox, path: '/health', container: `${network}-opensandbox` },
      { label: 'Browser Host', port: input.ports.browserHost, path: '/healthz', container: `${network}-browser` },
      { label: 'code-server', port: input.ports.codeServer, path: '/healthz', container: `${network}-code-server` },
    ]
    const settled = this.machineDriver.forwardPort
      ? await Promise.allSettled(probes.map((probe) => this.waitForMachineEndpoint(runInMachine, input.machineName, probe.port, probe.path)))
      : await Promise.allSettled(probes.map((probe) => this.waitForEndpoint(`http://127.0.0.1:${probe.port}`, probe.path)))
    const failureIndex = settled.findIndex((result) => result.status === 'rejected')
    if (failureIndex !== -1) {
      const probe = probes[failureIndex]!
      const error = (settled[failureIndex] as PromiseRejectedResult).reason
      const diagnostics = this.machineDriver.forwardPort
        ? await runInMachine(input.machineName, 'podman', ['logs', '--tail', '120', probe.container]).then((result) => result.stdout + result.stderr).catch(() => '')
        : ''
      throw new AgentHostError(
        'PROVISIONING_FAILED',
        `${error instanceof Error ? error.message : String(error)}${diagnostics.trim() ? `; ${probe.label} logs: ${diagnostics.trim().slice(-12_000)}` : ''}`,
        { retryable: true },
      )
    }
  }

  async stopServices(input: ProjectRuntimeServiceInput): Promise<void> {
    const runInMachine = this.requireRunner()
    const network = `openlink-project-${input.projectId.replaceAll('-', '').slice(0, 16)}`
    await this.cleanupSessionWorkloads(runInMachine, input.machineName, input.projectId)
    await Promise.all([
      this.ignoreMissingContainer(runInMachine(input.machineName, 'podman', ['stop', `${network}-opensandbox`])),
      this.ignoreMissingContainer(runInMachine(input.machineName, 'podman', ['stop', `${network}-browser`])),
      this.ignoreMissingContainer(runInMachine(input.machineName, 'podman', ['stop', `${network}-code-server`])),
    ])
  }

  async removeServices(input: ProjectRuntimeServiceInput): Promise<void> {
    const runInMachine = this.requireRunner()
    const network = `openlink-project-${input.projectId.replaceAll('-', '').slice(0, 16)}`
    await this.cleanupSessionWorkloads(runInMachine, input.machineName, input.projectId)
    await Promise.all([
      this.ignoreMissingContainer(runInMachine(input.machineName, 'podman', ['rm', '--force', `${network}-opensandbox`])),
      this.ignoreMissingContainer(runInMachine(input.machineName, 'podman', ['rm', '--force', `${network}-browser`])),
      this.ignoreMissingContainer(runInMachine(input.machineName, 'podman', ['rm', '--force', `${network}-code-server`])),
      this.ignoreMissingContainer(runInMachine(input.machineName, 'podman', ['network', 'rm', network])),
    ])
  }

  private async ignoreMissingContainer(operation: Promise<ProjectVmCommandResult>): Promise<void> {
    try {
      await operation
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/not found|no such|does not exist|cannot find/i.test(message)) throw error
    }
  }

  private async cleanupSessionWorkloads(
    runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>,
    machine: string,
    projectId: string,
  ): Promise<void> {
    if (this.engine === 'docker') {
      const primary = await runInMachine(machine, 'podman', ['ps', '--all', '--quiet', '--filter', 'label=opensandbox.io/id', '--filter', `label=openlink.project_id=${projectId}`])
      const primaryIds = primary.stdout.split(/\s+/).map((value) => value.trim()).filter((value) => /^[A-Za-z0-9]+$/.test(value))
      const related = [...primaryIds]
      for (const containerId of primaryIds) {
        const sandboxId = (await runInMachine(machine, 'podman', ['inspect', '--format', '{{index .Config.Labels "opensandbox.io/id"}}', containerId])).stdout.trim()
        if (!/^[A-Za-z0-9._-]+$/.test(sandboxId)) continue
        const sidecars = await runInMachine(machine, 'podman', ['ps', '--all', '--quiet', '--filter', `label=opensandbox.io/egress-sidecar-for=${sandboxId}`])
        related.push(...sidecars.stdout.split(/\s+/).map((value) => value.trim()).filter((value) => /^[A-Za-z0-9]+$/.test(value)))
      }
      if (related.length) await this.ignoreMissingContainer(runInMachine(machine, 'podman', ['rm', '--force', ...new Set(related)]))
      return
    }
    for (const label of ['opensandbox.io/id', 'opensandbox.io/egress-sidecar-for']) {
      const result = await runInMachine(machine, 'podman', ['ps', '--all', '--quiet', '--filter', `label=${label}`])
      const ids = result.stdout.split(/\s+/).map((value) => value.trim()).filter((value) => /^[A-Za-z0-9]+$/.test(value))
      if (ids.length) await this.ignoreMissingContainer(runInMachine(machine, 'podman', ['rm', '--force', ...ids]))
    }
  }

  /**
   * Session workers belong to the durable Project VM, not to the Agent Host
   * process that created them. Migrate both sandbox containers and their
   * egress sidecars to a VM-restart-safe policy. Explicit expiration/removal
   * still stops and deletes them; an OS or VM reboot starts them in place.
   */
  private async ensureSessionRestartPolicies(
    runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>,
    machine: string,
  ): Promise<void> {
    // Restore the network sidecar before the Agent process can make provider
    // requests. Podman update accepts one container per invocation on the
    // Project VM image, so migrate each durable workload independently.
    for (const label of ['opensandbox.io/egress-sidecar-for', 'opensandbox.io/id']) {
      const result = await runInMachine(machine, 'podman', ['ps', '--all', '--quiet', '--filter', `label=${label}`])
      const ids = result.stdout.split(/\s+/).map((value) => value.trim()).filter((value) => /^[A-Za-z0-9]+$/.test(value))
      for (const id of ids) {
        try {
          await runInMachine(machine, 'podman', ['update', '--restart', 'unless-stopped', id])
          const state = (await runInMachine(machine, 'podman', ['inspect', '--format', '{{.State.Status}}', id])).stdout.trim()
          if (['created', 'exited', 'dead'].includes(state)) await runInMachine(machine, 'podman', ['start', id])
        } catch (error) {
          // A stale session workload can hold an OpenSandbox ingress port or
          // fail its restart policy after a VM power cycle. Session workloads
          // are recoverable; they must never block the Project VM and its
          // control-plane services from becoming ready. Remove the exact
          // container so the next lease recovery materialises a clean one.
          console.warn(`OpenLink could not restore Project VM session workload ${id}; removing it: ${error instanceof Error ? error.message : String(error)}`)
          await runInMachine(machine, 'podman', ['rm', '--force', id]).catch((cleanupError) => {
            console.warn(`OpenLink could not remove Project VM session workload ${id}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`)
          })
        }
      }
    }
  }

  /**
   * Migrate the project-owned control-plane tree from older rootless user
   * namespaces before any service bind-mounts it. Earlier runtime versions
   * could leave entries owned by a subordinate UID; the current keep-id
   * mapping must be able to traverse and append to those durable sessions.
   * The migration is confined to `.openlink` inside this Project VM and never
   * touches the user's source tree.
   */
  private async prepareRootlessWorkspace(
    runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>,
    machine: string,
    workspacePath: string,
  ): Promise<void> {
    if (this.rootful) return
    const uid = (await runInMachine(machine, 'id', ['-u'])).stdout.trim()
    const gid = (await runInMachine(machine, 'id', ['-g'])).stdout.trim()
    if (!/^[0-9]+$/.test(uid) || !/^[0-9]+$/.test(gid)) {
      throw new AgentHostError('PROVISIONING_FAILED', 'Project VM returned an invalid workspace owner')
    }
    const owner = `${uid}:${gid}`
    const controlRoot = `${workspacePath}/.openlink`
    const browserRoot = `${controlRoot}/browser`
    const sessionRoot = `${controlRoot}/sessions`
    const canSudo = await runInMachine(machine, 'sudo', ['-n', 'true']).then(() => true).catch(() => false)
    if (canSudo) {
      await runInMachine(machine, 'sudo', ['-n', 'mkdir', '-p', browserRoot, sessionRoot])
      await runInMachine(machine, 'sudo', ['-n', 'chown', '-R', owner, controlRoot])
    } else {
      await runInMachine(machine, 'mkdir', ['-p', browserRoot, sessionRoot])
      await runInMachine(machine, 'chown', ['-R', owner, controlRoot]).catch(() => undefined)
    }
    await runInMachine(machine, 'chmod', ['700', controlRoot])
  }

  private requireRunner(): (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult> {
    const runner = this.machineDriver.runInMachine?.bind(this.machineDriver)
    if (!runner) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Project VM driver cannot execute services')
    return (name, command, args = []) => {
      const resolved = this.serviceCommand(command, args)
      return runner(name, resolved.command, resolved.args)
    }
  }

  /**
   * Translate the engine-neutral runtime command into the guest invocation
   * used by both the exec runner and the stdin streamer.
   */
  private serviceCommand(command: string, args: string[]): { command: string; args: string[] } {
    if (command === 'podman') {
      if (this.engine === 'docker') return { command: 'docker', args }
      if (this.rootful) return { command: 'sudo', args: ['-n', 'podman', ...args] }
    }
    return { command, args }
  }

  private async ensureImages(input: ProjectRuntimeServiceInput): Promise<void> {
    const runInMachine = this.requireRunner()
    const copyToMachine = this.machineDriver.copyToMachine?.bind(this.machineDriver)
    const copyRemoteToMachine = this.machineDriver.copyRemoteToMachine?.bind(this.machineDriver)
    const loadedArchives = new Set<string>()
    // Recover partial imports from both staging locations. Match archive names
    // before checking file types so stale desktop mounts cannot block startup.
    await runInMachine(input.machineName, 'sh', ['-c', [
      'for archive in /tmp/openlink-image-*.tar /var/tmp/openlink-image-*.tar; do',
      '  if [ ! -L "$archive" ] && [ -f "$archive" ]; then rm -f -- "$archive"; fi',
      'done',
    ].join('\n')]).catch(() => undefined)
    const imageNames = [input.opensandboxImage, input.browserHostImage, input.execdImage, input.egressImage, input.agentWorkerImage, input.agentRpcWorkerImage, input.codeServerImage]
    for (const image of imageNames) {
      const archive = input.imageArchives?.[image]
      const requestedRevision = input.imageArchiveVersions?.[image]
      const revisionPath = `${input.workspacePath}/.openlink/runtime-image-revisions/${image.replace(/[^A-Za-z0-9_.-]/g, '_')}.txt`
      let refreshExistingImage = false
      if (archive && requestedRevision) {
        const recorded = await runInMachine(input.machineName, 'cat', [revisionPath]).then((result) => result.stdout.trim()).catch(() => '')
        refreshExistingImage = recorded !== requestedRevision
      }
      const candidates = [image, `localhost/${image}`, `docker.io/${image}`]
      let existingImage: string | undefined
      for (const candidate of candidates) {
        const existsArgs = this.engine === 'docker' ? ['image', 'inspect', candidate] : ['image', 'exists', candidate]
        if (await runInMachine(input.machineName, 'podman', existsArgs).then(() => true).catch(() => false)) {
          existingImage = candidate
          break
        }
      }
      if (existingImage && !refreshExistingImage) {
        // `podman load` preserves the repository name embedded in an archive.
        // Images built by Docker/Podman therefore commonly arrive as
        // localhost/<name> or docker.io/<name>, while the runtime contract
        // intentionally uses the engine-neutral short name. Tag the alias
        // once so subsequent service creation never re-imports the archive.
        if (existingImage !== image) {
          await runInMachine(input.machineName, 'podman', ['tag', existingImage, image]).catch(() => undefined)
        }
        continue
      }
      if (!archive) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Image ' + image + ' is not loaded into project VM and no image archive is configured')
      if (loadedArchives.has(archive)) continue
      const streamToMachine = this.machineDriver.streamToMachine?.bind(this.machineDriver)
      let loaded: ProjectVmCommandResult
      if (!archive.startsWith('remote:') && streamToMachine) {
        // Feed the archive to `podman load` over SSH stdin. The bytes never
        // become a file on the Project disk, so a multi-gigabyte archive does
        // not permanently consume thin-overlay clusters even before the engine
        // starts storing the layers it actually needs.
        const streamed = this.serviceCommand('podman', ['load'])
        loaded = await streamToMachine(input.machineName, streamed.command, streamed.args, archive)
      } else {
        const filename = '/var/tmp/openlink-image-' + image.replace(/[^A-Za-z0-9_.-]/g, '_') + '.tar'
        if (archive.startsWith('remote:')) {
          if (!copyRemoteToMachine) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Remote image archive ' + archive + ' cannot be copied into project VM')
          await copyRemoteToMachine(input.machineName, archive.slice('remote:'.length), filename)
        } else {
          if (!copyToMachine) throw new AgentHostError('BACKEND_NOT_CONFIGURED', 'Image ' + image + ' is not loaded into project VM and no local image copier is configured')
          await copyToMachine(input.machineName, archive, filename)
        }
        try {
          loaded = await runInMachine(input.machineName, 'podman', ['load', '--input', filename])
        } finally {
          // Image archives are staging artifacts, not runtime state. Keeping all
          // seven tarballs on the VM disk can exhaust a fresh Project VM before
          // code-server is imported, even though the loaded layers still fit.
          // Always remove complete and partial uploads immediately.
          await runInMachine(input.machineName, 'rm', ['-f', filename]).catch(() => undefined)
        }
      }
      // The project image archives are saved with short names, which Podman
      // imports as docker.io/<image>. A Project VM can also have an older
      // localhost/<image> alias from its base disk. Prefer the reference
      // reported by this load, then update all aliases so OpenSandbox cannot
      // resolve the stale base-disk image on the next session.
      const loadedImageOutput = `${loaded.stdout}\n${loaded.stderr}`
      const loadedReferences = [...loadedImageOutput.matchAll(/Loaded image(?:\(s\))?:\s*([^\s,]+)/g)]
        .map((match) => match[1].trim())
      const importedCandidates = [...new Set([...loadedReferences, image, `docker.io/${image}`, `localhost/${image}`])]
      let importedImage: string | undefined
      for (const candidate of importedCandidates) {
        const existsArgs = this.engine === 'docker' ? ['image', 'inspect', candidate] : ['image', 'exists', candidate]
        if (await runInMachine(input.machineName, 'podman', existsArgs).then(() => true).catch(() => false)) {
          importedImage = candidate
          break
        }
      }
      if (importedImage) {
        for (const alias of [image, `localhost/${image}`, `docker.io/${image}`]) {
          if (alias !== importedImage) await runInMachine(input.machineName, 'podman', ['tag', importedImage, alias]).catch(() => undefined)
        }
      }
      if (requestedRevision) {
        await runInMachine(input.machineName, 'mkdir', ['-p', `${input.workspacePath}/.openlink/runtime-image-revisions`])
        await runInMachine(input.machineName, 'bash', ['-lc', `printf %s ${JSON.stringify(requestedRevision)} > ${JSON.stringify(revisionPath)}`])
      }
      loadedArchives.add(archive)
    }
  }

  private async ensureNetwork(runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>, machine: string, network: string): Promise<void> {
    try {
      await runInMachine(machine, 'podman', ['network', 'inspect', network])
    } catch {
      await runInMachine(machine, 'podman', ['network', 'create', network])
    }
  }

  private async ensurePodmanSocket(
    runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>,
    machine: string,
  ): Promise<string> {
    const socketPath = this.engine === 'docker'
      ? this.engineSocketPath
      : this.rootful ? '/run/podman/podman.sock' : await this.rootlessSocketPath(runInMachine, machine)
    if (this.engine === 'podman' && this.rootful) {
      // systemd creates /run/podman as a root-only directory. A plain
      // `test -S` from the guest login user cannot traverse it even though
      // the socket exists, so probe through the same sudo path used by the
      // rest of the rootful controller.
      await runInMachine(machine, 'sudo', ['-n', 'test', '-S', socketPath])
    } else {
      await runInMachine(machine, 'test', ['-S', socketPath])
    }
    return socketPath
  }

  private async rootlessSocketPath(
    runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>,
    machine: string,
  ): Promise<string> {
    const uid = (await runInMachine(machine, 'id', ['-u'])).stdout.trim()
    if (!/^[0-9]+$/.test(uid)) throw new AgentHostError('PROVISIONING_FAILED', 'Project VM returned an invalid Podman user id')
    return `/run/user/${uid}/podman/podman.sock`
  }

  private openSandboxConfig(input: ProjectRuntimeServiceInput): string {
    return [
      '[server]',
      'host = "0.0.0.0"',
      'port = 43122',
      'max_sandbox_timeout_seconds = 86400',
      '',
      '[runtime]',
      'type = "docker"',
      `execd_image = "${input.execdImage}"`,
      '',
      '[storage]',
      `allowed_host_paths = ["${input.workspacePath}", "${input.sessionStorageRoot}", "${projectGitPreviewWorktreeRoot(input.workspacePath)}", "/usr/local/bin/openlink-agent-desktop", "/run/user/1000/openlink-desktop-tool.sock", "/var/lib/openlink/agent-tools"]`,
      'volume_default_size = "1Gi"',
      '',
      '[store]',
      'type = "sqlite"',
      'path = "/workspace/.openlink/opensandbox.db"',
      '',
      '[docker]',
      'network_mode = "bridge"',
      // Rootless Podman maps container root to a subordinate UID by default.
      // The Project VM keeps session roots mode 0700, so ask Podman to map the
      // VM owner into the sandbox instead of weakening those permissions.
      ...(!this.rootful ? ['userns_mode = "keep-id"'] : []),
      // The OpenSandbox server runs in its own Project VM container. Its
      // server-proxy route must reach host-published execd ports through the
      // Podman gateway rather than the server container's own 127.0.0.1.
      `host_ip = "${this.engine === 'docker' ? 'host.docker.internal' : 'host.containers.internal'}"`,
      'port_range_min = 44000',
      'port_range_max = 50000',
      // Fedora CoreOS labels bind mounts by default. The Project VM is the
      // isolation boundary, so disable only the inner SELinux label check for
      // session containers in both rootful and rootless Podman modes. Without
      // this, a bind mount created from the VM workspace keeps its
      // `user_home_t` label and even uid 0 inside the sandbox is denied write
      // access; Pi then fails when it appends its native JSONL session. The VM
      // boundary and the OpenSandbox capability policy remain enforced.
      'security_opts = ["label=disable"]',
      // The agent worker opts into the execd bubblewrap bootstrap extension,
      // which intentionally adds CAP_SYS_ADMIN to the main container. Podman
      // rejects a capability that appears in both CapDrop and CapAdd, so keep
      // SYS_ADMIN out of the drop list here. It is still unavailable to normal
      // workloads because it is not granted unless that explicit extension is
      // present; the remaining capabilities stay dropped for every sandbox.
      'drop_capabilities = ["AUDIT_WRITE", "MKNOD", "NET_ADMIN", "NET_RAW", "SYS_MODULE", "SYS_PTRACE", "SYS_TIME", "SYS_TTY_CONFIG"]',
      'no_new_privileges = true',
      'pids_limit = 4096',
      '',
      '[egress]',
      `image = "${input.egressImage}"`,
      'mode = "dns+nft"',
      // TCG Project VMs can take longer than the OpenSandbox default while
      // mitmdump and the per-container trust store finish initializing.
      'readiness_timeout_seconds = 90',
      'disable_ipv6 = true',
      '',
      '[ingress]',
      'mode = "direct"',
      '',
    ].join('\n')
  }

  private async writeOpenSandboxConfig(
    runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>,
    input: ProjectRuntimeServiceInput,
    config: string,
  ): Promise<void> {
    const encoded = Buffer.from(config, 'utf8').toString('base64')
    const path = `${input.workspacePath}/.openlink/opensandbox.toml`
    await runInMachine(input.machineName, 'bash', ['-lc', `mkdir -p ${input.workspacePath}/.openlink && printf %s ${encoded} | base64 -d > ${path} && chmod 644 ${path}`])
  }

  private async ensureContainer(
    runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>,
    machine: string,
    input: {
      name: string
      image: string
      port: number
      containerPort: number
      network: string
      env: Record<string, string>
      volumes: string[]
      devices?: string[]
      user?: string
      securityOpts?: string[]
      usernsMode?: string
      entrypoint?: string[]
      command?: string[]
    },
  ): Promise<boolean> {
    let exists = false
    try {
      await runInMachine(machine, 'podman', ['container', 'inspect', input.name])
      exists = true
    } catch {}
    if (exists) {
      const state = await runInMachine(machine, 'podman', ['inspect', '--format', '{{json .State}}', input.name])
      const imageId = await runInMachine(machine, 'podman', ['image', 'inspect', '--format', '{{.Id}}', input.image])
      const containerImageId = await runInMachine(machine, 'podman', ['inspect', '--format', '{{.Image}}', input.name])
      const expectedConfigHash = this.containerConfigHash(input)
      const containerConfigHash = await runInMachine(machine, 'podman', ['inspect', '--format', '{{index .Config.Labels "io.openlink.project-runtime-config"}}', input.name])
      const parsedState = (() => {
        try { return JSON.parse(state.stdout) as { Status?: string; ExitCode?: number; Error?: string } } catch { return {} }
      })()
      const definitionMatches = containerImageId.stdout.trim() === imageId.stdout.trim()
        && containerConfigHash.stdout.trim() === expectedConfigHash
      if (parsedState.Status === 'running' && definitionMatches) return false

      // A stopped, definition-identical service with no engine error is
      // durable state, not a failed bootstrap. Project VM shutdown stops these
      // containers; recreating them on the next Agent Host startup discards
      // warm Chromium/Supabase/control-plane state and turns every restart
      // into a cold provision. Chromium may report SIGTERM/SIGKILL as 137/143
      // even during an orderly guest poweroff, so ExitCode is not a reliable
      // corruption signal here. Resume the exact container in place; endpoint
      // health validation immediately below remains the readiness authority.
      if (definitionMatches && parsedState.Status === 'exited'
        && !parsedState.Error) {
        await runInMachine(machine, 'podman', ['start', input.name])
        return false
      }
      if (!definitionMatches || parsedState.Status !== 'running') {
        await runInMachine(machine, 'podman', ['rm', '--force', input.name])
      }
    }
    const expectedConfigHash = this.containerConfigHash(input)
    const args = ['run', '--detach', '--name', input.name, '--network', input.network, '--publish', `${this.publishAddress}:${input.port}:${input.containerPort}`]
    // Do not inherit a host search domain into the project network. All
    // cross-service names are resolved by aardvark-dns; a host suffix can
    // produce an IPv6 answer for an otherwise IPv4-only container network.
    args.push('--dns-search', 'dns.podman')
    // Service control planes are Project-VM residents. Let Podman restore
    // them as soon as the VM boots instead of waiting for the first chat turn
    // to cold-start the project. An explicit `podman stop` still suppresses
    // automatic restart until the runtime manager starts it again.
    args.push('--restart', 'unless-stopped')
    args.push('--label', `io.openlink.project-runtime-config=${expectedConfigHash}`)
    if (this.engine === 'docker') {
      args.push('--add-host', 'host.docker.internal:host-gateway')
      args.push('--add-host', 'host.containers.internal:host-gateway')
    }
    if (input.usernsMode) args.push('--userns', input.usernsMode)
    if (input.user) args.push('--user', input.user)
    for (const securityOpt of input.securityOpts ?? []) args.push('--security-opt', securityOpt)
    for (const device of input.devices ?? []) args.push('--device', device)
    for (const value of input.entrypoint ?? []) args.push('--entrypoint', value)
    for (const [key, value] of Object.entries(input.env)) args.push('--env', `${key}=${value}`)
    for (const volume of input.volumes) args.push('--volume', volume)
    args.push(input.image, ...(input.command ?? []))
    await runInMachine(machine, 'podman', args)
    return true
  }

  private containerConfigHash(input: {
    name: string
    image: string
    port: number
    containerPort: number
    network: string
    env: Record<string, string>
    volumes: string[]
    devices?: string[]
    user?: string
    securityOpts?: string[]
    usernsMode?: string
    entrypoint?: string[]
    command?: string[]
  }): string {
    const canonical = JSON.stringify({
      image: input.image,
      port: input.port,
      containerPort: input.containerPort,
      publishAddress: this.publishAddress,
      dnsSearch: 'dns.podman',
      network: input.network,
      env: Object.fromEntries(Object.entries(input.env).sort(([left], [right]) => left.localeCompare(right))),
      volumes: input.volumes,
      ...(input.devices?.length ? { devices: input.devices } : {}),
      user: input.user ?? null,
      securityOpts: input.securityOpts ?? [],
      usernsMode: input.usernsMode ?? null,
      entrypoint: input.entrypoint ?? [],
      command: input.command ?? [],
      restartPolicy: 'unless-stopped',
    })
    return createHash('sha256').update(canonical).digest('hex')
  }

  private async waitForEndpoint(url: string, path: string): Promise<void> {
    const deadline = Date.now() + 120_000
    let lastError: unknown
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`${url}${path}`, { signal: AbortSignal.timeout(2_000) })
        if (response.ok) return
        lastError = new Error(`HTTP ${response.status}`)
      } catch (error) {
        lastError = error
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250))
    }
    throw new AgentHostError('PROVISIONING_FAILED', `Project runtime endpoint ${url} did not become ready: ${lastError instanceof Error ? lastError.message : String(lastError)}`, { retryable: true })
  }

  private async waitForMachineEndpoint(
    runInMachine: (name: string, command: string, args?: string[]) => Promise<ProjectVmCommandResult>,
    machine: string,
    port: number,
    path: string,
  ): Promise<void> {
    const deadline = Date.now() + 120_000
    let lastError: unknown
    while (Date.now() < deadline) {
      try {
        // Health endpoints are VM-local control-plane services. Never let a
        // developer or remote-host HTTP proxy turn a loopback probe into an
        // external request (or a proxy-generated 503 page).
        await runInMachine(machine, 'curl', ['--noproxy', '*', '--fail', '--silent', '--show-error', '--max-time', '2', `http://127.0.0.1:${port}${path}`])
        return
      } catch (error) {
        lastError = error
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 500))
    }
    throw new AgentHostError('PROVISIONING_FAILED', `Project VM endpoint ${port}${path} did not become ready: ${lastError instanceof Error ? lastError.message : String(lastError)}`, { retryable: true })
  }
}
