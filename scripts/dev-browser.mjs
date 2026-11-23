import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { access, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureZokerbase } from './zokerbase.mjs'
import { ensureZero, stopZero } from './zero.mjs'
import { ensureBundledPodmanPlatformEngine } from './lib/bundled-podman-runtime.mjs'
import { localRuntimeCacheRoot } from './lib/local-runtime-cache.mjs'
import { bundledToolchainPaths, packageManagerCommand, prependPath, resolveHostPlatform, resolveUserStateRoot } from './lib/host-platform.mjs'
import { assertProjectVmArtifactManifest, projectVmArtifactContract } from './lib/project-vm-artifact.mjs'
import { assertUbuntuProjectVmArtifactManifest, UBUNTU_PROJECT_VM_ARCHITECTURE } from './lib/ubuntu-project-vm-artifact.mjs'
import { hardenUserOnlySecret } from './lib/windows-security.mjs'
import { assertWindowsHyperVHostReady } from './lib/windows-hyperv.mjs'
import { assertCivilizationSource } from './lib/civilization-source.mjs'
import { scopeWorkHostEnvironment } from './lib/work-host-environment.mjs'

const root = new URL('../', import.meta.url)
const browserHostDirectory = new URL('../services/browser-host/', import.meta.url)
const agentHostDirectory = new URL('../services/agent-host/', import.meta.url)
const agentWorkerDirectory = new URL('../services/agent-worker/', import.meta.url)
const agentRpcWorkerDirectory = new URL('../services/agent-rpc-worker/', import.meta.url)
const sandboxRuntimeDirectory = new URL('../services/sandbox-runtime/', import.meta.url)
const browserProtocolDirectory = new URL('../packages/browser-protocol/', import.meta.url)
const knowledgeServiceDirectory = new URL('../services/knowledge-service/', import.meta.url)
const workHostDirectory = new URL('../services/work-host/', import.meta.url)
const rootPath = resolve(fileURLToPath(root))
const configuredWebRoot = process.env.OPENLINK_WEB_ROOT?.trim()
const webRootPath = resolve(configuredWebRoot || rootPath)
const runtimeMode = (process.env.OPENLINK_RUNTIME_MODE ?? 'local').trim().toLowerCase()
if (runtimeMode !== 'local' && runtimeMode !== 'cloud') throw new Error('OPENLINK_RUNTIME_MODE must be either local or cloud')
const architecture = (process.env.OPENLINK_ARCHITECTURE ?? 't1').trim().toLowerCase()
if (architecture !== 't1' && architecture !== 't2' && architecture !== 'e1') throw new Error('OPENLINK_ARCHITECTURE must be t1, t2 or e1')
const useUbuntuProjectVm = runtimeMode === 'local' && (architecture === 't1' || architecture === 't2')
const ubuntuProjectVmArchitecture = useUbuntuProjectVm ? architecture : undefined
const hostPlatform = resolveHostPlatform()
const localRuntimeCache = localRuntimeCacheRoot()
const projectVmArtifact = projectVmArtifactContract({ host: hostPlatform })
const toolchain = bundledToolchainPaths(rootPath)
const legacyProviderSecretPath = fileURLToPath(new URL('../.openlink-runtime/provider-secret.key', import.meta.url))
const userStateRoot = resolveUserStateRoot(rootPath, { host: hostPlatform })
const providerSecretPath = resolve(userStateRoot, 'provider-secret.key')
const supervisorSecretRoot = resolve(userStateRoot, 'runtime-secrets')
const podmanCommand = toolchain.podman
const podmanHelperBinariesDir = toolchain.bin
const podmanConfigRoot = fileURLToPath(new URL('../.openlink-runtime/podman-config/', import.meta.url))
// Podman defaults its machine disks to the macOS system volume under $HOME.
// OpenLink's repository can live on a separate data volume, so keep every
// mutable machine disk together with the rest of the product runtime. This
// also makes a Project VM genuinely owned by OpenLink rather than by a
// developer's global Podman installation.
const podmanDataRoot = fileURLToPath(new URL('../.openlink-runtime/podman-data/', import.meta.url))
const podmanContainersRoot = resolve(podmanConfigRoot, 'containers')
const podmanContainersConfig = resolve(podmanContainersRoot, 'containers.conf')
const podmanPolicy = resolve(podmanContainersRoot, 'policy.json')
const podmanConnections = resolve(podmanContainersRoot, 'podman-connections.json')
if (runtimeMode === 'local') {
  process.env.CONTAINERS_CONF ||= podmanContainersConfig
  process.env.CONTAINERS_POLICY ||= podmanPolicy
  process.env.PODMAN_CONNECTIONS_CONF ||= podmanConnections
}
const projectVmStateRoot = ubuntuProjectVmArchitecture === 't2'
  ? fileURLToPath(new URL('../.openlink-runtime/project-vms/t2/', import.meta.url))
  : fileURLToPath(new URL('../.openlink-runtime/project-vms', import.meta.url))
const projectImageRoot = process.env.OPENLINK_RUNTIME_IMAGE_ROOT?.trim()
  ? resolve(process.env.OPENLINK_RUNTIME_IMAGE_ROOT)
  : hostPlatform.platform === 'linux'
    ? resolve(localRuntimeCache, 'project-images')
    : fileURLToPath(new URL('../.openlink-runtime/images/', import.meta.url))
const projectSupabaseArtifactRoot = process.env.OPENLINK_PROJECT_SUPABASE_ROOT?.trim()
  ? resolve(process.env.OPENLINK_PROJECT_SUPABASE_ROOT)
  : hostPlatform.platform === 'linux'
    ? resolve(localRuntimeCache, 'project-supabase')
    : fileURLToPath(new URL('../.openlink-runtime/project-supabase/', import.meta.url))
const projectSupabaseImageOutputRoot = process.env.OPENLINK_PROJECT_SUPABASE_IMAGE_OUTPUT_ROOT?.trim()
  ? resolve(process.env.OPENLINK_PROJECT_SUPABASE_IMAGE_OUTPUT_ROOT)
  : resolve(projectSupabaseArtifactRoot, 'images', hostPlatform.architecture === 'x64' ? 'amd64' : 'arm64')
// The T1 base carries Project Supabase images and runtime files but not the
// release attestation. The Agent Host installs this seed into the project
// state root before the controller verifies the golden image. E1 keeps its
// baked seed unless an operator explicitly supplies an override.
const projectSupabaseSeedPath = process.env.OPENLINK_PROJECT_SUPABASE_SEED?.trim()
  ? resolve(process.env.OPENLINK_PROJECT_SUPABASE_SEED)
  : fileURLToPath(new URL('../.openlink-runtime/project-supabase/cache/seed.json', import.meta.url))
const projectVmBaseRoot = fileURLToPath(new URL('../.openlink-runtime/project-vm-base/', import.meta.url))
const projectVmBaseManifestPath = `${projectVmBaseRoot}/manifest.json`
const ubuntuProjectVmBaseRoot = fileURLToPath(new URL(ubuntuProjectVmArchitecture === 't2' ? '../.openlink-runtime/project-vm-base/t2/' : '../.openlink-runtime/project-vm-base/ubuntu/', import.meta.url))
const ubuntuProjectVmBaseManifestPath = `${ubuntuProjectVmBaseRoot}/manifest.json`
const hostUrl = process.env.OPENLINK_BROWSER_HOST_URL || 'http://127.0.0.1:43120'
const agentHostUrl = process.env.OPENLINK_AGENT_HOST_URL || 'http://127.0.0.1:43121'
const desktopAgentHostUrl = process.env.OPENLINK_DESKTOP_AGENT_HOST_URL || 'http://127.0.0.1:43123'
const knowledgeServiceUrl = process.env.OPENLINK_KNOWLEDGE_SERVICE_URL || 'http://127.0.0.1:43124'
const workHostUrl = process.env.OPENLINK_WORK_HOST_URL || 'http://127.0.0.1:43127'
const workHostDataRoot = fileURLToPath(new URL('../.openlink-runtime/work-host/', import.meta.url))

function localPublicAgentGatewayUrl() {
  // The Agent Host may bind to 127.0.0.1 while the browser reaches OpenLink
  // at localhost (or the inverse). Those are different schemeful sites, so
  // an iframe cannot return the gateway's SameSite cookie after bootstrap.
  // Keep the public gateway host aligned with the app's explicit local URL;
  // production deployments supply their own authenticated public gateway.
  const configured = process.env.OPENLINK_BROWSER_GATEWAY_PUBLIC_URL || process.env.OPENLINK_AGENT_PUBLIC_URL
  if (configured) return configured
  const gateway = new URL(agentHostUrl)
  const appUrl = process.env.OPENLINK_APP_URL
  if (appUrl) {
    try {
      const app = new URL(appUrl)
      if (['localhost', '127.0.0.1', '[::1]'].includes(app.hostname)) gateway.hostname = app.hostname
    } catch {
      // The configured app URL is independently validated by the web app.
    }
  } else if (gateway.hostname === '127.0.0.1' || gateway.hostname === '[::1]') {
    gateway.hostname = 'localhost'
  }
  return gateway.toString().replace(/\/$/, '')
}

const agentGatewayPublicUrl = localPublicAgentGatewayUrl()
// `localhost` and `127.0.0.1` are different schemeful sites. Both are first-
// class Local URLs, so accept both for Browser and code-server iframe gateways.
// The web port is whatever this supervisor actually launches Next on (PORT),
// so the browser/code-server gateway frame-ancestors allowlist must follow
// it instead of a hardcoded historical default.
const webPort = String(Number(process.env.PORT || 3000))
const localAllowedOrigins = process.env.OPENLINK_BROWSER_ALLOWED_ORIGINS || `http://localhost:${webPort},http://127.0.0.1:${webPort}`
const localGatewayAllowedOrigins = process.env.OPENLINK_BROWSER_GATEWAY_ALLOWED_ORIGINS || localAllowedOrigins
const localBrowserGatewayUpstreamOrigin = process.env.OPENLINK_BROWSER_GATEWAY_UPSTREAM_ORIGIN || `http://localhost:${webPort}`
const desktopGatewayInternalOrigin = localGatewayAllowedOrigins.split(',')[0]?.trim() || `http://localhost:${webPort}`

function lifecycleMode(argv) {
  const modeIndex = argv.indexOf('--mode')
  const mode = modeIndex === -1 ? 'development' : argv[modeIndex + 1]
  if (mode !== 'development' && mode !== 'production') {
    throw new Error('OpenLink lifecycle mode must be development or production')
  }
  return mode
}

const mode = lifecycleMode(process.argv.slice(2))
const splitWebRequested = process.argv.includes('--split-web')
if (splitWebRequested && !configuredWebRoot) {
  throw new Error('Set OPENLINK_WEB_ROOT to a separate Linux filesystem checkout before running `pnpm dev:split`')
}
if (splitWebRequested && webRootPath === rootPath) {
  throw new Error('OPENLINK_WEB_ROOT must point to a checkout separate from the backend/runtime checkout')
}
if (webRootPath !== rootPath) {
  if (mode !== 'development') {
    throw new Error('OPENLINK_WEB_ROOT is supported only by the development supervisor; production uses the sealed Web artifact')
  }
  let webPackage
  try {
    webPackage = JSON.parse(await readFile(resolve(webRootPath, 'package.json'), 'utf8'))
  } catch {
    throw new Error(`OPENLINK_WEB_ROOT must contain an OpenLink checkout with package.json: ${webRootPath}`)
  }
  const runtimePackage = JSON.parse(await readFile(resolve(rootPath, 'package.json'), 'utf8'))
  if (webPackage.scripts?.['dev:web'] !== runtimePackage.scripts?.['dev:web'] || webPackage.dependencies?.next !== runtimePackage.dependencies?.next) {
    throw new Error('The Web checkout must use the same dev:web command and Next.js version as the backend/runtime checkout')
  }
  try {
    await access(resolve(webRootPath, 'node_modules', 'next'))
  } catch {
    throw new Error(`Install Web dependencies on the Linux filesystem first: cd ${webRootPath} && pnpm install --frozen-lockfile`)
  }
  process.stdout.write(`Using Web/BFF source from ${webRootPath}\n`)
}
let projectVmBase

async function loadUbuntuProjectVmBase() {
  let manifest
  try {
    manifest = JSON.parse(await readFile(ubuntuProjectVmBaseManifestPath, 'utf8'))
  } catch {
    throw new Error(`OpenLink ${architecture.toUpperCase()} Ubuntu Project VM image manifest is missing. Build the matching base artifact or start E1 with \`-e1\`.`)
  }
  const architectureName = UBUNTU_PROJECT_VM_ARCHITECTURE[process.arch]
  if (!architectureName) throw new Error(`${architecture.toUpperCase()} does not support the ${process.arch} architecture; start E1 with -e1`)
  const validated = assertUbuntuProjectVmArtifactManifest(manifest, { architecture: architectureName })
  const diskPath = resolve(ubuntuProjectVmBaseRoot, validated.disk)
  const kernelPath = resolve(ubuntuProjectVmBaseRoot, validated.kernel.file)
  const initrdPath = resolve(ubuntuProjectVmBaseRoot, validated.initrd.file)
  for (const [label, path, expected] of [
    ['disk', diskPath, manifest.diskBytes],
    ['kernel', kernelPath, validated.kernel.bytes],
    ['initrd', initrdPath, validated.initrd.bytes],
  ]) {
    let metadata
    try {
      metadata = await stat(path)
    } catch {
      throw new Error(`OpenLink ${architecture.toUpperCase()} Ubuntu Project VM ${label} image is missing: ${path}`)
    }
    if (!metadata.isFile() || metadata.size !== expected) {
      throw new Error(`OpenLink ${architecture.toUpperCase()} Ubuntu Project VM ${label} size does not match its manifest: ${path}`)
    }
  }
  return {
    fingerprint: validated.fingerprint,
    disk: validated.disk,
    diskPath,
    kernelPath,
    initrdPath,
    rootDevice: validated.rootDevice,
    manifest,
  }
}

async function loadProjectVmBase() {
  let manifest
  try {
    manifest = JSON.parse(await readFile(projectVmBaseManifestPath, 'utf8'))
  } catch {
    throw new Error('OpenLink Project VM image manifest is missing. Run `OPENLINK_BUILD_ARTIFACTS=1 pnpm start` during image production.')
  }
  assertProjectVmArtifactManifest(manifest, projectVmArtifact)
  const disk = typeof manifest.disk === 'string' && manifest.disk.trim() ? manifest.disk.trim() : ''
  if (!disk || typeof manifest.fingerprint !== 'string' || !manifest.fingerprint) {
    throw new Error('OpenLink Project VM image manifest does not contain a bootable local disk image')
  }
  const diskPath = resolve(projectVmBaseRoot, disk)
  try {
    await access(diskPath, constants.R_OK)
  } catch {
    throw new Error(`OpenLink Project VM disk image is missing: ${diskPath}`)
  }
  return { fingerprint: manifest.fingerprint, disk, diskPath }
}

async function persistentProviderSecret() {
  const readProtectedSecret = async () => {
    await hardenUserOnlySecret(providerSecretPath)
    return (await readFile(providerSecretPath, 'utf8')).trim()
  }
  // Windows releases before the native per-user state boundary stored this
  // credential beside Hyper-V disks. Migrate it without rotating the key:
  // write with exclusive creation, harden and verify the destination, then
  // remove the legacy copy only after byte-for-byte persistence is proven.
  if (hostPlatform.platform === 'win32') {
    try {
      await access(providerSecretPath, constants.F_OK)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      try {
        const legacy = await readFile(legacyProviderSecretPath, 'utf8')
        await mkdir(dirname(providerSecretPath), { recursive: true, mode: 0o700 })
        await writeFile(providerSecretPath, legacy, { mode: 0o600, flag: 'wx' }).catch(async (writeError) => {
          if (writeError?.code !== 'EEXIST') throw writeError
        })
        await hardenUserOnlySecret(providerSecretPath)
        if (await readFile(providerSecretPath, 'utf8') !== legacy) {
          throw new Error('Windows provider secret migration did not preserve the existing credential')
        }
        await rm(legacyProviderSecretPath)
      } catch (migrationError) {
        if (migrationError?.code !== 'ENOENT') throw migrationError
      }
    }
  }
  if (process.env.OPENLINK_PROVIDER_SECRET_KEY) {
    try {
      const existing = (await readFile(providerSecretPath, 'utf8')).trim()
      if (existing) return readProtectedSecret()
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await mkdir(dirname(providerSecretPath), { recursive: true, mode: 0o700 })
    await writeFile(providerSecretPath, `${process.env.OPENLINK_PROVIDER_SECRET_KEY}\n`, { mode: 0o600, flag: 'wx' }).catch(async (error) => {
      if (error?.code !== 'EEXIST') throw error
    })
    return readProtectedSecret()
  }
  try {
    const existing = (await readFile(providerSecretPath, 'utf8')).trim()
    if (existing) return readProtectedSecret()
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  await mkdir(dirname(providerSecretPath), { recursive: true, mode: 0o700 })
  const secret = randomBytes(32).toString('base64')
  await writeFile(providerSecretPath, `${secret}\n`, { mode: 0o600, flag: 'wx' }).catch(async (error) => {
    if (error?.code !== 'EEXIST') throw error
  })
  return readProtectedSecret()
}

async function persistentRuntimeSecret(name, supplied, encoding = 'base64url', byteLength = 48) {
  if (supplied?.trim()) return supplied.trim()
  if (!/^[a-z0-9-]{1,64}$/.test(name)) throw new Error('OpenLink runtime secret name is invalid')
  const secretPath = resolve(supervisorSecretRoot, `${name}.key`)
  const readProtected = async () => {
    await hardenUserOnlySecret(secretPath)
    const value = (await readFile(secretPath, 'utf8')).trim()
    if (!value) throw new Error(`OpenLink runtime secret is empty: ${name}`)
    return value
  }
  try {
    return await readProtected()
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  await mkdir(supervisorSecretRoot, { recursive: true, mode: 0o700 })
  const secret = randomBytes(byteLength).toString(encoding)
  await writeFile(secretPath, `${secret}\n`, { mode: 0o600, flag: 'wx' }).catch(async (error) => {
    if (error?.code !== 'EEXIST') throw error
  })
  return readProtected()
}

function enforceIsolatedMachineVolumes(contents) {
  const output = []
  let inMachine = false
  let foundMachine = false
  let wroteVolumes = false
  for (const line of contents.split(/\r?\n/)) {
    const section = line.match(/^\s*\[([^\]]+)\]\s*$/)?.[1]
    if (section) {
      if (inMachine && !wroteVolumes) output.push('volumes = []')
      inMachine = section === 'machine'
      if (inMachine) foundMachine = true
      output.push(line)
      continue
    }
    if (inMachine && /^\s*volumes\s*=/.test(line)) {
      if (!wroteVolumes) output.push('volumes = []')
      wroteVolumes = true
      continue
    }
    output.push(line)
  }
  if (inMachine && !wroteVolumes) output.push('volumes = []')
  if (!foundMachine) output.push('[machine]', 'volumes = []')
  return `${output.join('\n').trim()}\n`
}

async function ensurePodmanConfig() {
  // Keep the machine client configuration inside OpenLink's runtime instead
  // of mutating the user's global Podman configuration. Project VMs must not
  // inherit Podman's macOS defaults (/Users, /private, /var/folders); their
  // only durable filesystem is the Project-owned virtual disk.
  const containersDirectory = `${podmanConfigRoot}/containers`
  await mkdir(podmanDataRoot, { recursive: true, mode: 0o700 })
  await mkdir(containersDirectory, { recursive: true, mode: 0o700 })
  const policyPath = `${containersDirectory}/policy.json`
  try {
    const existing = (await readFile(policyPath, 'utf8')).trim()
    if (!existing) await writeFile(policyPath, '{"default":[{"type":"insecureAcceptAnything"}]}\n', { mode: 0o600 })
  } catch (error) {
    if (error?.code === 'ENOENT') await writeFile(policyPath, '{"default":[{"type":"insecureAcceptAnything"}]}\n', { mode: 0o600 })
    else throw error
  }
  const configPath = `${containersDirectory}/containers.conf`
  const helperConfig = `[engine]\nhelper_binaries_dir = ["${podmanHelperBinariesDir.replaceAll('\\', '/')}"]\n`
  try {
    let existing = await readFile(configPath, 'utf8')
    let next = existing
    if (!next.includes('helper_binaries_dir')) next = `${next.trimEnd()}\n${helperConfig}`
    next = enforceIsolatedMachineVolumes(next)
    if (next !== existing) await writeFile(configPath, `${next.trimEnd()}\n`, { mode: 0o600 })
  } catch (error) {
    if (error?.code === 'ENOENT') await writeFile(configPath, enforceIsolatedMachineVolumes(helperConfig), { mode: 0o600 })
    else throw error
  }
}

async function executable(candidates) {
  if (process.env.OPENLINK_CHROME_EXECUTABLE) return process.env.OPENLINK_CHROME_EXECUTABLE
  const availableCandidates = [...candidates]
  try {
    const { chromium } = await import('playwright')
    availableCandidates.push(chromium.executablePath())
  } catch {
    // Playwright is an optional development dependency. Keep packaged and
    // minimal installs working through the configured/system-browser paths.
  }
  for (const candidate of availableCandidates) {
    try {
      await access(candidate, constants.X_OK)
      return candidate
    } catch {}
  }
  throw new Error('No Chromium-family executable found. Set OPENLINK_CHROME_EXECUTABLE.')
}

function run(command, args, options = {}) {
  return spawn(packageManagerCommand(command), args, { shell: false, stdio: 'inherit', windowsHide: true, ...options })
}

async function waitForExit(child, label) {
  const code = await new Promise((resolve) => child.once('exit', resolve))
  if (code !== 0) throw new Error(`${label} exited with code ${code ?? 1}`)
}

if (runtimeMode === 'cloud') {
  if (Number(process.versions.node.split('.')[0]) < 22) {
    throw new Error('OpenLink Cloud SDK Host requires Node 22 or newer.')
  }
  const cloudHostPort = Number(process.env.OPENLINK_CLOUD_HOST_PORT || 43126)
  if (!Number.isSafeInteger(cloudHostPort) || cloudHostPort < 1 || cloudHostPort > 65_535) {
    throw new Error('OPENLINK_CLOUD_HOST_PORT must be between 1 and 65535')
  }
  const cloudHostUrl = process.env.OPENLINK_CLOUD_HOST_URL?.trim() || `http://127.0.0.1:${cloudHostPort}`
  const cloudHostOrigin = new URL(cloudHostUrl)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(cloudHostOrigin.hostname)
    || cloudHostOrigin.protocol !== 'http:'
    || cloudHostOrigin.pathname !== '/'
    || cloudHostOrigin.search
    || cloudHostOrigin.hash
    || cloudHostOrigin.port !== String(cloudHostPort)) {
    throw new Error('OPENLINK_CLOUD_HOST_URL must be the loopback URL for OPENLINK_CLOUD_HOST_PORT')
  }
  const cloudHostApiToken = await persistentRuntimeSecret(
    'cloud-sdk-host-api-token',
    process.env.OPENLINK_CLOUD_HOST_API_TOKEN,
  )
  const cloudProviderSecret = await persistentRuntimeSecret(
    'cloud-provider-secret',
    process.env.OPENLINK_CLOUD_PROVIDER_SECRET_KEY,
    'base64',
    32,
  )
  const cloudAgentCheckpointKey = await persistentRuntimeSecret(
    'cloud-agent-checkpoint-key',
    process.env.OPENLINK_CLOUD_AGENT_CHECKPOINT_KEY,
    'base64',
    32,
  )
  const cloudAgentCheckpointDirectory = resolve(userStateRoot, 'cloud-agent-checkpoints')
  const cloudEnvironment = { ...process.env }
  for (const key of Object.keys(cloudEnvironment)) {
    if (/^(OPENLINK_(?:LOCAL_|PROJECT_|PODMAN_|REMOTE_|DESKTOP_|BROWSER_|AGENT_|KNOWLEDGE_|SUPABASE_|ZERO_|RUNTIME_IMAGE|STUDIO_|PROVIDER_|SSH_|OPENSANDBOX_|CODE_SERVER_)|OPEN_SANDBOX_|ZOKERBASE_|NEXT_PUBLIC_ZOKERBASE_|CONTAINERS_|PODMAN_)/.test(key)) {
      cloudEnvironment[key] = ''
    }
  }
  Object.assign(cloudEnvironment, {
    OPENLINK_RUNTIME_MODE: 'cloud',
    NEXT_PUBLIC_OPENLINK_RUNTIME_MODE: 'cloud',
    OPENLINK_CLOUD_COMPUTER_SERVICE_ZONES: process.env.OPENLINK_CLOUD_COMPUTER_SERVICE_ZONES?.trim() || '',
    OPENLINK_CLOUD_HOST_URL: cloudHostOrigin.origin,
    OPENLINK_CLOUD_HOST_API_TOKEN: cloudHostApiToken,
    OPENLINK_CLOUD_HOST_PORT: String(cloudHostPort),
    OPENLINK_CLOUD_AGENT_CHECKPOINT_KEY: cloudAgentCheckpointKey,
    OPENLINK_CLOUD_AGENT_CHECKPOINT_DIR: cloudAgentCheckpointDirectory,
    OPENLINK_PROVIDER_SECRET_KEY: cloudProviderSecret,
    // Existing server routes consume these compatibility names. Populate
    // them only from explicit Cloud configuration; never inherit Local host
    // endpoints or credentials from the parent shell.
    OPENLINK_AGENT_HOST_URL: process.env.OPENLINK_CLOUD_AGENT_HOST_URL?.trim() || '',
    OPENLINK_AGENT_API_TOKEN: process.env.OPENLINK_CLOUD_AGENT_API_TOKEN?.trim() || '',
    OPENLINK_BROWSER_GATEWAY_PUBLIC_URL: process.env.OPENLINK_CLOUD_BROWSER_GATEWAY_PUBLIC_URL?.trim() || '',
    OPENLINK_KNOWLEDGE_SERVICE_URL: process.env.OPENLINK_CLOUD_KNOWLEDGE_SERVICE_URL?.trim() || '',
    OPENLINK_KNOWLEDGE_INTERNAL_TOKEN: process.env.OPENLINK_CLOUD_KNOWLEDGE_INTERNAL_TOKEN?.trim() || '',
  })

  if (mode === 'production') {
    const webBuild = run('npm', ['run', 'build:web'], { cwd: webRootPath, env: cloudEnvironment })
    await waitForExit(webBuild, 'OpenLink Cloud web production build')
  }

  // The Cloud Computer Host owns the user-bound VTSLX Pi RPC stream and
  // encrypted reconnect checkpoints. It does not provision Local Agent
  // workers, Browser services, Podman, or Project VMs.
  const cloudHost = run(process.execPath, [resolve(rootPath, 'scripts/cloud-computer-host.mjs')], {
    cwd: rootPath,
    env: cloudEnvironment,
  })
  await waitForHealth(cloudHostUrl, cloudHost, 'OpenLink Cloud Computer Host', '/healthz', 'cloud-computer-host')

  // Cloud also runs the Web/BFF. Local Agent, Browser, Studio proxy, Podman,
  // and Project VM services remain exclusive to the Local profile.
  const webScript = mode === 'production' ? 'start:web' : 'dev:web'
  const web = run('npm', ['run', webScript, '--', '--hostname', '0.0.0.0'], {
    cwd: webRootPath,
    env: cloudEnvironment,
  })
  process.stdout.write(`OpenLink Cloud profile: Computer Host on ${cloudHostOrigin.origin}, Web on port ${process.env.PORT || '3000'}\n`)

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      web.kill(signal)
      cloudHost.kill(signal)
    })
  }
  let exitedChild
  const exitCode = await new Promise((resolveExit) => {
    web.once('exit', (code) => { exitedChild = web; resolveExit(code) })
    cloudHost.once('exit', (code) => { exitedChild = cloudHost; resolveExit(code) })
  })
  const peer = exitedChild === web ? cloudHost : web
  if (peer.exitCode === null) {
    peer.kill('SIGTERM')
    await new Promise((resolveExit) => peer.once('exit', resolveExit))
  }
  process.exit(exitCode ?? 0)
}

async function ensureNpmDependencies(name, directory, extraInputs = []) {
  const markerRoot = fileURLToPath(new URL('../.openlink-runtime/service-dependencies/', import.meta.url))
  const packageJson = await readFile(new URL('package.json', directory))
  const packageLock = await readFile(new URL('package-lock.json', directory))
  const fingerprint = createHash('sha256')
    .update(packageJson)
    .update(packageLock)
    .update(process.versions.node)
  for (const input of extraInputs) fingerprint.update(await readFile(input))
  const dependencyFingerprint = fingerprint.digest('hex')
  const markerPath = `${markerRoot}/${name}.json`
  const nodeModulesPath = fileURLToPath(new URL('node_modules/', directory))
  let current = false
  try {
    const marker = JSON.parse(await readFile(markerPath, 'utf8'))
    await access(nodeModulesPath, constants.F_OK)
    current = marker.fingerprint === dependencyFingerprint
  } catch {}
  if (current) return

  // Service dependencies are part of the OpenLink lifecycle.  A dropped
  // registry connection must not leave a half-installed service that looks
  // current on the next startup, so use npm's deterministic lockfile install
  // with bounded transport retries and write the marker only after success.
  const install = run(packageManagerCommand('npm'), [
    'ci',
    '--ignore-scripts',
    // Dependency installation is a startup prerequisite, while npm's audit
    // and funding lookups are release/maintenance concerns. Keeping them out
    // of the runtime path prevents a slow registry advisory request from
    // blocking every local service behind Knowledge Service initialization.
    '--no-audit',
    '--no-fund',
    '--fetch-retries=5',
    '--fetch-retry-factor=2',
    '--fetch-retry-mintimeout=20000',
    '--fetch-retry-maxtimeout=120000',
  ], {
    cwd: directory,
    env: {
      ...process.env,
      NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY || '1',
      npm_config_registry: process.env.OPENLINK_NPM_REGISTRY || 'https://registry.npmjs.org',
    },
  })
  await waitForExit(install, `${name} dependency installation`)
  await mkdir(markerRoot, { recursive: true, mode: 0o700 })
  await writeFile(markerPath, `${JSON.stringify({ fingerprint: dependencyFingerprint, node: process.version, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
}

async function waitForHealth(url, child, name, path = '/healthz', expectedService, headers = undefined) {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${name} exited with code ${child.exitCode}`)
    try {
      const response = await fetch(`${url}${path}`, headers ? { headers } : undefined)
      if (response.ok) {
        if (!expectedService) return
        const payload = await response.json().catch(() => null)
        if (payload?.status === 'ok' && payload.service === expectedService) return
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`${name} did not become healthy within 120 seconds`)
}

async function ensureSandboxRuntimeReady() {
  await ensureNpmDependencies('sandbox-runtime', sandboxRuntimeDirectory)
  const build = run(packageManagerCommand('npm'), ['run', 'build'], { cwd: sandboxRuntimeDirectory })
  await waitForExit(build, 'Sandbox Runtime build')
}

async function ensureHostServicesReady() {
  await assertCivilizationSource(rootPath)
  // File dependencies are packed by npm at install time. Build the exact
  // repository-owned packages first so a clean Windows or macOS checkout
  // never installs a link whose published `files` set lacks dist output.
  const protocolBuild = run(packageManagerCommand('npm'), ['run', 'build'], { cwd: browserProtocolDirectory })
  await waitForExit(protocolBuild, 'Browser Protocol build')
  await ensureSandboxRuntimeReady()
  await ensureNpmDependencies('browser-host', browserHostDirectory)
  await ensureNpmDependencies('agent-host', agentHostDirectory)
  const browserBuild = run(packageManagerCommand('npm'), ['run', 'build'], { cwd: browserHostDirectory })
  await waitForExit(browserBuild, 'Browser Host build')
  const agentBuild = run(packageManagerCommand('npm'), ['run', 'build'], { cwd: agentHostDirectory })
  await waitForExit(agentBuild, 'Agent Host build')
}

async function ensureWorkHostReady() {
  await ensureNpmDependencies('work-host', workHostDirectory)
  const build = run(process.execPath, ['scripts/build-work-host.mjs'], { cwd: root })
  await waitForExit(build, 'Work Host build')
}

if (Number(process.versions.node.split('.')[0]) < 22) {
  const candidates = [
    process.env.OPENLINK_NODE_EXECUTABLE,
    process.env.HOME ? `${process.env.HOME}/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node` : undefined,
    '/opt/homebrew/bin/node',
  ].filter(Boolean)
  let replacement
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK)
      replacement = candidate
      break
    } catch {}
  }
  if (!replacement) throw new Error('Local Agent development requires Node 22.19 or newer. Set OPENLINK_NODE_EXECUTABLE.')
  const child = run(replacement, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    cwd: root,
    env: { ...process.env, PATH: prependPath(dirname(replacement)) },
  })
  process.exit(await new Promise((resolveExit) => child.once('exit', (code) => resolveExit(code ?? 1))))
}
let ubuntuQemuSystem
let ubuntuQemuImg
let ubuntuMke2fs
if (useUbuntuProjectVm) {
  if (process.platform !== 'linux') {
    throw new Error(`${architecture.toUpperCase()} requires Linux with QEMU/KVM. Start the existing E1 isolation architecture with \`-e1\` on this host.`)
  }
  try {
    await access('/dev/kvm', constants.R_OK | constants.W_OK)
  } catch {
    throw new Error(`${architecture.toUpperCase()} requires readable/writable /dev/kvm. Enable host KVM, or start E1 with \`-e1\`.`)
  }
  ubuntuQemuSystem = process.env.OPENLINK_QEMU_SYSTEM_COMMAND?.trim() || '/usr/bin/qemu-system-x86_64'
  ubuntuQemuImg = process.env.OPENLINK_QEMU_IMG_COMMAND?.trim() || '/usr/bin/qemu-img'
  ubuntuMke2fs = process.env.OPENLINK_MKE2FS_COMMAND?.trim() || '/usr/sbin/mke2fs'
  for (const candidate of [ubuntuQemuSystem, ubuntuQemuImg, ubuntuMke2fs, '/usr/bin/ssh', '/usr/bin/scp', '/usr/bin/ssh-keygen']) {
    try {
      await access(candidate, constants.X_OK)
    } catch {
      throw new Error(`${architecture.toUpperCase()} requires ${candidate}. Install QEMU/OpenSSH or start E1 with \`-e1\`.`)
    }
  }
  try {
    await access(projectSupabaseSeedPath, constants.R_OK)
  } catch {
    throw new Error(`${architecture.toUpperCase()} requires the Project Supabase image seed at ${projectSupabaseSeedPath}. Export it from a verified E1 Project VM or set OPENLINK_PROJECT_SUPABASE_SEED.`)
  }
} else {
  const podmanBuild = run(process.execPath, ['scripts/ensure-podman-toolchain.mjs'], { cwd: root })
  await waitForExit(podmanBuild, 'Podman toolchain build')
  await ensurePodmanConfig()
  if (hostPlatform.platform === 'darwin' && runtimeMode === 'local') {
    projectVmBase = await loadProjectVmBase()
    process.env.OPENLINK_PODMAN_COMMAND = podmanCommand
    process.env.XDG_CONFIG_HOME = podmanConfigRoot
    process.env.XDG_DATA_HOME = podmanDataRoot
    process.env.CONTAINERS_HELPER_BINARY_DIR = podmanHelperBinariesDir
    process.env.CONTAINERS_CONF = podmanContainersConfig
    process.env.CONTAINERS_POLICY = podmanPolicy
    process.env.PODMAN_CONNECTIONS_CONF = podmanConnections
    process.env.PATH = prependPath(podmanHelperBinariesDir)
    await ensureBundledPodmanPlatformEngine(rootPath, {
      podman: podmanCommand,
      host: hostPlatform,
      baseDisk: projectVmBase.diskPath,
    })
  }
  if (hostPlatform.platform === 'win32') {
    await assertWindowsHyperVHostReady(podmanCommand, {
      commandOptions: {
        env: {
          ...process.env,
          XDG_CONFIG_HOME: podmanConfigRoot,
          XDG_DATA_HOME: podmanDataRoot,
          CONTAINERS_MACHINE_PROVIDER: hostPlatform.provider,
          CONTAINERS_HELPER_BINARY_DIR: podmanHelperBinariesDir,
          CONTAINERS_CONF: podmanContainersConfig,
          CONTAINERS_POLICY: podmanPolicy,
          PODMAN_CONNECTIONS_CONF: podmanConnections,
          PATH: prependPath(podmanHelperBinariesDir),
        },
      },
    })
  }
}
const providerSecret = await persistentProviderSecret()
const apiToken = await persistentRuntimeSecret('browser-api-token', process.env.OPENLINK_BROWSER_API_TOKEN)
const tokenSecret = await persistentRuntimeSecret('browser-token-secret', process.env.OPENLINK_BROWSER_TOKEN_SECRET)
const agentApiToken = await persistentRuntimeSecret('agent-api-token', process.env.OPENLINK_AGENT_API_TOKEN)
const substrateApiToken = await persistentRuntimeSecret('substrate-api-token', process.env.OPENLINK_SUBSTRATE_API_TOKEN)
const desktopAgentApiToken = await persistentRuntimeSecret('desktop-agent-api-token', process.env.OPENLINK_DESKTOP_AGENT_API_TOKEN)
const openSandboxApiToken = await persistentRuntimeSecret('opensandbox-api-token', process.env.OPEN_SANDBOX_API_KEY)
const knowledgeApiToken = await persistentRuntimeSecret('knowledge-api-token', process.env.OPENLINK_KNOWLEDGE_INTERNAL_TOKEN)
const workHostApiToken = await persistentRuntimeSecret('work-host-api-token', process.env.OPENLINK_WORK_HOST_API_TOKEN)
const projectRuntimeProvisionerId = await persistentRuntimeSecret('project-runtime-provisioner-id', process.env.OPENLINK_PROJECT_RUNTIME_PROVISIONER_ID, 'hex')
const localZokerbase = runtimeMode === 'local' ? await ensureZokerbase() : null
let localZero = null
const knowledgeServiceEnabled = runtimeMode === 'local'
  || Boolean(process.env.OPENLINK_ZERO_URL && (process.env.OPENLINK_KNOWLEDGE_ZOKERBASE_SERVICE_KEY || process.env.OPENLINK_SUPABASE_SERVICE_ROLE_KEY))

const chromeExecutable = await executable([
  ...hostPlatform.chromiumCandidates,
])

// Agent Host's desktop entrypoint imports this repository-owned runtime via
// a local package link. Keep the link usable during ordinary development
// starts as well as artifact builds; otherwise a missing ignored `dist/`
// directory aborts the supervisor before Next.js can start.
await ensureHostServicesReady()
if (runtimeMode === 'local') await ensureWorkHostReady()

if (process.env.OPENLINK_BUILD_ARTIFACTS === '1') {
  if (runtimeMode === 'local') {
    const zeroImageBuild = run(process.execPath, ['scripts/build-zero-images.mjs'], {
      cwd: root,
      env: {
        ...process.env,
        OPENLINK_ZERO_ALLOW_UPSTREAM_ACQUISITION: process.env.OPENLINK_ZERO_ALLOW_UPSTREAM_ACQUISITION || '0',
        OPENLINK_IMAGE_BUILD_NETWORK: process.env.OPENLINK_IMAGE_BUILD_NETWORK || (process.platform === 'linux' ? 'host' : ''),
      },
    })
    await waitForExit(zeroImageBuild, 'Zero image artifact build')
  }
  await ensureNpmDependencies('pi', new URL('../services/pi/', import.meta.url))

  const piSync = run(process.execPath, ['scripts/sync-pi-runtime.mjs'], { cwd: root })
  await waitForExit(piSync, 'Pi runtime sync')

  const piRuntimeManifest = new URL('../packages/pi-runtime/manifest.json', import.meta.url)
  await ensureNpmDependencies('agent-worker', agentWorkerDirectory, [piRuntimeManifest])
  await ensureNpmDependencies('agent-rpc-worker', agentRpcWorkerDirectory, [piRuntimeManifest])
  await ensureNpmDependencies('knowledge-service', knowledgeServiceDirectory)

  const workerBuild = run(packageManagerCommand('npm'), ['run', 'build'], { cwd: agentWorkerDirectory })
  await waitForExit(workerBuild, 'Agent Worker build')
  const rpcWorkerBuild = run(packageManagerCommand('npm'), ['run', 'build'], { cwd: agentRpcWorkerDirectory })
  await waitForExit(rpcWorkerBuild, 'Agent RPC Worker build')
  const knowledgeBuild = run(packageManagerCommand('npm'), ['run', 'build'], { cwd: knowledgeServiceDirectory })
  await waitForExit(knowledgeBuild, 'Knowledge Service build')
  const projectSupabaseSync = run(process.execPath, ['scripts/sync-project-supabase.mjs'], {
    cwd: root,
    env: { ...process.env, OPENLINK_PROJECT_SUPABASE_ROOT: projectSupabaseArtifactRoot },
  })
  await waitForExit(projectSupabaseSync, 'Project Supabase release sync')
  const projectSupabaseImages = run(process.execPath, ['scripts/build-project-supabase-images.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      OPENLINK_PROJECT_SUPABASE_ROOT: projectSupabaseArtifactRoot,
      OPENLINK_PROJECT_SUPABASE_IMAGE_OUTPUT_ROOT: projectSupabaseImageOutputRoot,
    },
  })
  await waitForExit(projectSupabaseImages, 'Project Supabase image artifacts')
  const projectVmBaseBuild = run(process.execPath, ['scripts/build-project-vm-base.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      OPENLINK_PROJECT_SUPABASE_ROOT: projectSupabaseArtifactRoot,
      OPENLINK_PODMAN_COMMAND: podmanCommand,
      XDG_CONFIG_HOME: podmanConfigRoot,
      XDG_DATA_HOME: podmanDataRoot,
      CONTAINERS_HELPER_BINARY_DIR: podmanHelperBinariesDir,
      OPENLINK_STOP_ACTIVE_MACHINES: '1',
      CONTAINERS_MACHINE_PROVIDER: process.env.CONTAINERS_MACHINE_PROVIDER || hostPlatform.provider,
      PATH: prependPath(podmanHelperBinariesDir),
    },
  })
  await waitForExit(projectVmBaseBuild, 'Project VM base image build')
  const projectVmDiskBuild = run(process.execPath, ['scripts/build-project-vm-disk.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      OPENLINK_PODMAN_COMMAND: podmanCommand,
      OPENLINK_RUNTIME_IMAGE_ROOT: projectImageRoot,
      OPENLINK_IMAGE_BUILD_NETWORK: process.env.OPENLINK_IMAGE_BUILD_NETWORK || (process.platform === 'linux' ? 'host' : ''),
      XDG_CONFIG_HOME: podmanConfigRoot,
      XDG_DATA_HOME: podmanDataRoot,
      CONTAINERS_HELPER_BINARY_DIR: podmanHelperBinariesDir,
      CONTAINERS_MACHINE_PROVIDER: process.env.CONTAINERS_MACHINE_PROVIDER || hostPlatform.provider,
      PATH: prependPath(podmanHelperBinariesDir),
    },
  })
  await waitForExit(projectVmDiskBuild, 'Project VM disk image build')
  const projectImagesBuild = run(process.execPath, ['scripts/build-project-runtime-images.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      OPENLINK_PODMAN_COMMAND: podmanCommand,
      XDG_CONFIG_HOME: podmanConfigRoot,
      XDG_DATA_HOME: podmanDataRoot,
      CONTAINERS_HELPER_BINARY_DIR: podmanHelperBinariesDir,
      OPENLINK_STOP_ACTIVE_MACHINES: '1',
      CONTAINERS_MACHINE_PROVIDER: process.env.CONTAINERS_MACHINE_PROVIDER || hostPlatform.provider,
      PATH: prependPath(podmanHelperBinariesDir),
    },
  })
  await waitForExit(projectImagesBuild, 'Project runtime image build')

}

// `npm start` is the source-tree production entry point. Always produce a
// fresh web artifact here: reusing an existing `.next` directory can retain
// build-time public configuration from another deployment domain. Packaged
// self-hosted releases use openlinkctl and their sealed standalone artifact,
// so this does not compile on customer startup.
if (mode === 'production') {
  const webBuild = run('npm', ['run', 'build:web'], {
    cwd: root,
    env: runtimeMode === 'local' && localZokerbase
      ? {
          ...process.env,
          OPENLINK_RUNTIME_MODE: 'local',
          NEXT_PUBLIC_OPENLINK_RUNTIME_MODE: 'local',
          OPENLINK_LOCAL_ZOKERBASE_URL: localZokerbase.url,
          OPENLINK_LOCAL_ZOKERBASE_PUBLISHABLE_KEY: localZokerbase.publishableKey,
          NEXT_PUBLIC_SUPABASE_URL: localZokerbase.url,
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: localZokerbase.publishableKey,
        }
      : process.env,
  })
  await waitForExit(webBuild, 'OpenLink web production build')
}

if (runtimeMode === 'local') localZero = await ensureZero()

if (knowledgeServiceEnabled) {
  if (process.env.OPENLINK_BUILD_ARTIFACTS !== '1') await ensureNpmDependencies('knowledge-service', knowledgeServiceDirectory)
  const knowledgeBuild = run(packageManagerCommand('npm'), ['run', 'build'], { cwd: knowledgeServiceDirectory })
  await waitForExit(knowledgeBuild, 'Knowledge Service build')
}

const ubuntuProjectVmBase = useUbuntuProjectVm ? await loadUbuntuProjectVmBase() : undefined
if (!useUbuntuProjectVm) projectVmBase ||= await loadProjectVmBase()

const shared = {
  ...process.env,
  OPENLINK_DESKTOP_MODE: process.env.OPENLINK_DESKTOP_MODE?.trim() || (architecture === 't2' ? 'wayland-rdp' : 'ubuntu-container'),
  OPENLINK_DESKTOP_SCOPE: useUbuntuProjectVm ? 'project' : 'session',
  OPENLINK_ARCHITECTURE: architecture,
  OPENLINK_UBUNTU_DESKTOP_ISO: process.env.OPENLINK_UBUNTU_DESKTOP_ISO?.trim()
    || resolve(rootPath, '.openlink-runtime/ubuntu/26.10/ubuntu-26.10-desktop-amd64.iso'),
  OPENLINK_RUNTIME_IMAGE_ROOT: projectImageRoot,
  OPENLINK_PROJECT_SUPABASE_ROOT: projectSupabaseArtifactRoot,
  ...(useUbuntuProjectVm || process.env.OPENLINK_PROJECT_SUPABASE_SEED?.trim()
    ? { OPENLINK_PROJECT_SUPABASE_SEED: projectSupabaseSeedPath }
    : {}),
  OPENLINK_RUNTIME_MODE: runtimeMode,
  NEXT_PUBLIC_OPENLINK_RUNTIME_MODE: runtimeMode,
  // Local development commonly points a custom provider at an HTTP gateway on
  // the LAN (for example a llama.cpp/OpenAI-compatible server). Cloud and
  // remote deployments keep the strict public-HTTPS default.
  OPENLINK_ALLOW_INSECURE_PROVIDER_ENDPOINTS: process.env.OPENLINK_ALLOW_INSECURE_PROVIDER_ENDPOINTS
    || (runtimeMode === 'local' ? '1' : '0'),
  OPENLINK_KNOWLEDGE_SERVICE_URL: knowledgeServiceUrl,
  OPENLINK_KNOWLEDGE_INTERNAL_TOKEN: knowledgeApiToken,
  ...(localZero ? {
    OPENLINK_ZERO_URL: localZero.url,
    OPENLINK_ZERO_HEALTH_URL: localZero.healthUrl,
  } : {}),
  ...(localZokerbase ? {
    OPENLINK_LOCAL_ZOKERBASE_URL: localZokerbase.url,
    OPENLINK_LOCAL_ZOKERBASE_PUBLISHABLE_KEY: localZokerbase.publishableKey,
    OPENLINK_LOCAL_ZOKERBASE_SECRET_KEY: localZokerbase.secretKey,
    OPENLINK_LOCAL_ZOKERBASE_DATABASE_URL: localZokerbase.databaseUrl,
    // Compatibility aliases for the existing Supabase API client layer.
    OPENLINK_LOCAL_SUPABASE_URL: localZokerbase.url,
    OPENLINK_LOCAL_SUPABASE_PUBLISHABLE_KEY: localZokerbase.publishableKey,
    OPENLINK_LOCAL_SUPABASE_SECRET_KEY: localZokerbase.secretKey,
    OPENLINK_LOCAL_DATABASE_URL: localZokerbase.databaseUrl,
    // Local is a complete independent identity and data domain. Never inject
    // Cloud URL, JWT material, or client keys into this process.
    NEXT_PUBLIC_SUPABASE_URL: localZokerbase.url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: localZokerbase.publishableKey,
    OPENLINK_KNOWLEDGE_ZOKERBASE_URL: localZokerbase.url,
    OPENLINK_KNOWLEDGE_ZOKERBASE_SERVICE_KEY: localZokerbase.secretKey,
  } : {}),
  OPENLINK_BROWSER_API_TOKEN: apiToken,
  OPENLINK_BROWSER_TOKEN_SECRET: tokenSecret,
  OPENLINK_BROWSER_ALLOWED_ORIGINS: localAllowedOrigins,
  // The local dev preview commonly runs on localhost/127.0.0.1. Keep this
  // default scoped to the dev orchestrator; deployed Browser Hosts still
  // require the explicit server-side policy setting.
  OPENLINK_BROWSER_ALLOW_LOOPBACK: process.env.OPENLINK_BROWSER_ALLOW_LOOPBACK || 'true',
  OPENLINK_BROWSER_HOST: '127.0.0.1',
  OPENLINK_BROWSER_PORT: new URL(hostUrl).port || '43120',
  OPENLINK_BROWSER_PUBLIC_URL: hostUrl,
  OPENLINK_BROWSER_HOST_URL: hostUrl,
  OPENLINK_CHROME_EXECUTABLE: chromeExecutable,
  OPENLINK_AGENT_API_TOKEN: agentApiToken,
  OPENLINK_PROVIDER_SECRET_KEY: providerSecret,
  OPENLINK_DESKTOP_AGENT_API_TOKEN: desktopAgentApiToken,
  OPENLINK_AGENT_HOST_URL: agentHostUrl,
  // Browser/code-editor URLs must be same-site with the web application so
  // their HttpOnly gateway cookies work inside sandboxed iframes. Remote
  // deployments provide their authenticated HTTPS gateway explicitly.
  OPENLINK_BROWSER_GATEWAY_PUBLIC_URL: agentGatewayPublicUrl,
  OPENLINK_AGENT_PUBLIC_URL: agentGatewayPublicUrl,
  // Remote browsers cannot resolve the Agent Host's loopback address. The
  // narrow LAN proxy exposes only capability-bearing Browser, Desktop, and
  // code-server gateway routes on this port.
  OPENLINK_DESKTOP_GATEWAY_PROXY_PORT: '43125',
  OPENLINK_DESKTOP_GATEWAY_INTERNAL_ORIGIN: desktopGatewayInternalOrigin,
  OPENLINK_BROWSER_GATEWAY_ALLOWED_ORIGINS: localGatewayAllowedOrigins,
  OPENLINK_BROWSER_GATEWAY_UPSTREAM_ORIGIN: localBrowserGatewayUpstreamOrigin,
  OPENLINK_DESKTOP_AGENT_HOST_URL: desktopAgentHostUrl,
  OPENLINK_AGENT_HOST: '127.0.0.1',
  OPENLINK_AGENT_PORT: new URL(agentHostUrl).port || '43121',
  OPENLINK_DESKTOP_AGENT_HOST: '127.0.0.1',
  OPENLINK_DESKTOP_AGENT_PORT: new URL(desktopAgentHostUrl).port || '43123',
  OPENLINK_STUDIO_ORIGIN: process.env.OPENLINK_STUDIO_ORIGIN || 'http://localhost:3002',
  OPENLINK_STUDIO_PORT: String(Number(process.env.OPENLINK_STUDIO_PORT || 3002)),
  OPENLINK_NODE_EXECUTABLE: process.execPath,
  OPENLINK_AGENT_WORKSPACE_ROOT: fileURLToPath(root),
  OPENLINK_AGENT_STORAGE_ROOT: fileURLToPath(new URL('../.agent-data/', import.meta.url)),
  OPENLINK_AGENT_WORKER_IMAGE: 'openlink/agent-worker:dev',
  OPENLINK_AGENT_RPC_WORKER_IMAGE: 'openlink/agent-rpc-worker:dev',
  OPENLINK_BROWSER_HOST_IMAGE: 'openlink/browser-host:dev',
  OPENLINK_CODE_SERVER_IMAGE: 'openlink/code-server:dev',
  OPENLINK_OPENSANDBOX_SERVER_IMAGE: 'openlink/opensandbox-server:dev',
  OPENLINK_OPENSANDBOX_EXECD_IMAGE: 'openlink/opensandbox-execd:dev',
  OPENLINK_OPENSANDBOX_EGRESS_IMAGE: 'openlink/opensandbox-egress:dev',
  OPENLINK_PODMAN_COMMAND: podmanCommand,
  OPENLINK_PODMAN_HELPER_BINARIES_DIR: podmanHelperBinariesDir,
  CONTAINERS_HELPER_BINARY_DIR: podmanHelperBinariesDir,
  CONTAINERS_CONF: podmanContainersConfig,
  CONTAINERS_POLICY: podmanPolicy,
  PODMAN_CONNECTIONS_CONF: podmanConnections,
  XDG_CONFIG_HOME: podmanConfigRoot,
  XDG_DATA_HOME: podmanDataRoot,
  // AppleHV uses the bundled vfkit + gvproxy artifacts and does not require
  // a system krunkit/libkrun installation on macOS.
  CONTAINERS_MACHINE_PROVIDER: process.env.CONTAINERS_MACHINE_PROVIDER || hostPlatform.provider,
  OPENLINK_PROJECT_VM_STATE_ROOT: projectVmStateRoot,
  OPENLINK_PROJECT_VM_DRIVER: useUbuntuProjectVm ? 'ubuntu-qemu' : 'podman-machine',
  OPENLINK_PROJECT_VM_BASE_DISK: useUbuntuProjectVm ? ubuntuProjectVmBase.diskPath : projectVmBase.diskPath,
  ...(useUbuntuProjectVm ? {
    OPENLINK_PROJECT_VM_BASE_FINGERPRINT: ubuntuProjectVmBase.fingerprint,
    OPENLINK_PROJECT_VM_KERNEL: ubuntuProjectVmBase.kernelPath,
    OPENLINK_PROJECT_VM_INITRD: ubuntuProjectVmBase.initrdPath,
    OPENLINK_PROJECT_VM_ROOT_DEVICE: ubuntuProjectVmBase.rootDevice,
    OPENLINK_PROJECT_VM_GUEST_USER: 'openlink',
    OPENLINK_PROJECT_VM_GUEST_WORKSPACE_ROOT: '/home/openlink/openlink/projects',
    OPENLINK_PROJECT_VM_MEMORY_MB: process.env.OPENLINK_PROJECT_VM_MEMORY_MB || '12288',
    OPENLINK_QEMU_SYSTEM_COMMAND: ubuntuQemuSystem,
    OPENLINK_QEMU_IMG_COMMAND: ubuntuQemuImg,
    OPENLINK_MKE2FS_COMMAND: ubuntuMke2fs,
    OPENLINK_SSH_COMMAND: process.env.OPENLINK_SSH_COMMAND || '/usr/bin/ssh',
    OPENLINK_SCP_COMMAND: process.env.OPENLINK_SCP_COMMAND || '/usr/bin/scp',
    OPENLINK_SSH_KEYGEN_COMMAND: process.env.OPENLINK_SSH_KEYGEN_COMMAND || '/usr/bin/ssh-keygen',
  } : {
    OPENLINK_PROJECT_VM_GUEST_USER: 'core',
    OPENLINK_PROJECT_VM_GUEST_WORKSPACE_ROOT: '/home/core/openlink/projects',
    OPENLINK_PROJECT_VM_MEMORY_MB: process.env.OPENLINK_PROJECT_VM_MEMORY_MB || '8192',
  }),
  OPENLINK_PROJECT_VM_BOOTSTRAP: '1',
  // Rootful here is inside the isolated Project VM, not on the macOS host.
  // OpenSandbox's egress/Credential Vault sidecar requires NET_ADMIN; keep the
  // unsafe rootless credential path opt-in and explicit for development.
  OPENLINK_PROJECT_VM_ROOTFUL: process.env.OPENLINK_PROJECT_VM_ROOTFUL || '1',
  // The durable queue uses this opaque host identity to reclaim its own lease
  // immediately after an application restart instead of waiting five minutes.
  OPENLINK_PROJECT_RUNTIME_PROVISIONER_ID: projectRuntimeProvisionerId,
  OPENLINK_ALLOW_UNSAFE_ROOTLESS_PROVIDER_CREDENTIALS: process.env.OPENLINK_ALLOW_UNSAFE_ROOTLESS_PROVIDER_CREDENTIALS || '0',
  OPENLINK_PROJECT_RUNTIME_IMAGE_ARCHIVES: JSON.stringify({
    'openlink/agent-worker:dev': `${projectImageRoot}/openlink_agent-worker_dev.tar`,
    'openlink/agent-rpc-worker:dev': `${projectImageRoot}/openlink_agent-rpc-worker_dev.tar`,
    'openlink/browser-host:dev': `${projectImageRoot}/openlink_browser-host_dev.tar`,
    'openlink/code-server:dev': `${projectImageRoot}/openlink_code-server_dev.tar`,
    'openlink/opensandbox-server:dev': `${projectImageRoot}/openlink_opensandbox-server_dev.tar`,
    'openlink/opensandbox-execd:dev': `${projectImageRoot}/openlink_opensandbox-execd_dev.tar`,
    'openlink/opensandbox-egress:dev': `${projectImageRoot}/openlink_opensandbox-egress_dev.tar`,
  }),
  // Optional privileged projection writer. The service-role key is never
  // exposed to the browser or forwarded to a worker; it is consumed only by
  // Agent Host's project_runtimes status updater.
  ...(localZokerbase || process.env.OPENLINK_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    ? { OPENLINK_SUPABASE_URL: localZokerbase?.url || process.env.OPENLINK_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL }
    : {}),
  ...(localZokerbase?.secretKey || process.env.OPENLINK_SUPABASE_SERVICE_ROLE_KEY
    ? { OPENLINK_SUPABASE_SERVICE_ROLE_KEY: localZokerbase?.secretKey || process.env.OPENLINK_SUPABASE_SERVICE_ROLE_KEY }
    : {}),
  // Kept as constructor configuration for the project-scoped backend; no
  // process-global OpenSandbox is started by this orchestrator.
  OPEN_SANDBOX_DOMAIN: process.env.OPEN_SANDBOX_DOMAIN || '127.0.0.1:43122',
  OPEN_SANDBOX_API_KEY: openSandboxApiToken,
  OPENSANDBOX_SERVER_API_KEY: openSandboxApiToken,
}

const {
  shared: serviceEnvironment,
  workHost: workHostEnvironment,
  web: webEnvironment,
} = scopeWorkHostEnvironment(shared, {
  runtime: {
    SLATE_DATA_ROOT: workHostDataRoot,
    SLATE_HOST_PORT: new URL(workHostUrl).port || '43127',
    SLATE_GATEWAY_TOKEN: workHostApiToken,
    SLATE_GATEWAY_REQUIRE_AUTH: '1',
    SLATE_USE_EXISTING_BOX_EXEC_DAEMON: '1',
    SLATE_DISABLE_SEND_ACCEPT_RETURN: '1',
    OPENLINK_WORK_HOST_APP_ORIGIN: process.env.OPENLINK_WORK_HOST_APP_ORIGIN || `http://127.0.0.1:${webPort}`,
    OPENLINK_WORK_HOST_ALLOW_MCP_FAKE_IP: process.env.OPENLINK_WORK_HOST_ALLOW_MCP_FAKE_IP,
    OPENLINK_WORK_HOST_TRANSCRIPTION_BASE_URL: process.env.OPENLINK_WORK_HOST_TRANSCRIPTION_BASE_URL,
    OPENLINK_WORK_HOST_TRANSCRIPTION_MODEL: process.env.OPENLINK_WORK_HOST_TRANSCRIPTION_MODEL,
    OPENLINK_WORK_HOST_TRANSCRIPTION_API_KEY: process.env.OPENLINK_WORK_HOST_TRANSCRIPTION_API_KEY,
    OPENLINK_WORK_HOST_SPEECH_BASE_URL: process.env.OPENLINK_WORK_HOST_SPEECH_BASE_URL,
    OPENLINK_WORK_HOST_SPEECH_MODEL: process.env.OPENLINK_WORK_HOST_SPEECH_MODEL,
    OPENLINK_WORK_HOST_SPEECH_VOICE: process.env.OPENLINK_WORK_HOST_SPEECH_VOICE,
    OPENLINK_WORK_HOST_SPEECH_API_KEY: process.env.OPENLINK_WORK_HOST_SPEECH_API_KEY,
    OPENLINK_WORK_HOST_REALTIME_BASE_URL: process.env.OPENLINK_WORK_HOST_REALTIME_BASE_URL,
    OPENLINK_WORK_HOST_REALTIME_MODEL: process.env.OPENLINK_WORK_HOST_REALTIME_MODEL,
    OPENLINK_WORK_HOST_REALTIME_VOICE: process.env.OPENLINK_WORK_HOST_REALTIME_VOICE,
    OPENLINK_WORK_HOST_REALTIME_API_KEY: process.env.OPENLINK_WORK_HOST_REALTIME_API_KEY,
    OPENLINK_AGENT_HOST_URL: agentHostUrl,
    OPENLINK_SUBSTRATE_API_TOKEN: substrateApiToken,
  },
  bff: {
    OPENLINK_WORK_HOST_URL: workHostUrl,
    OPENLINK_WORK_HOST_API_TOKEN: workHostApiToken,
  },
})

const browserHost = run(process.execPath, ['dist/src/main.js'], { cwd: browserHostDirectory, env: serviceEnvironment })
await waitForHealth(hostUrl, browserHost, 'Browser Host')
const knowledgeService = knowledgeServiceEnabled
  ? run(process.execPath, ['dist/src/main.js'], { cwd: knowledgeServiceDirectory, env: serviceEnvironment })
  : null
if (knowledgeService) await waitForHealth(knowledgeServiceUrl, knowledgeService, 'Knowledge Service')
// The substrate token is least-privilege: only the Agent Host validates it and
// only Work-host presents it. It is not inherited by the web or browser hosts.
const agentHost = run(process.execPath, ['dist/src/main.js'], {
  cwd: agentHostDirectory,
  env: { ...serviceEnvironment, OPENLINK_SUBSTRATE_API_TOKEN: substrateApiToken },
})
await waitForHealth(agentHostUrl, agentHost, 'Agent Host')
let shuttingDown = false
let workHost = null
let workHostRestartTimer = null
let workHostRestartAttempts = 0

function scheduleWorkHostRestart(exitCode) {
  if (shuttingDown) return
  workHostRestartAttempts += 1
  if (workHostRestartAttempts > 5) {
    console.error('[openlink] Work Host repeatedly failed to stay alive; shutting down')
    void shutdown('SIGTERM').finally(() => process.exit(exitCode ?? 1))
    return
  }
  const delay = Math.min(30_000, 1_000 * 2 ** (workHostRestartAttempts - 1))
  console.error(`[openlink] Work Host exited with code ${exitCode ?? 1}; restarting in ${delay}ms (attempt ${workHostRestartAttempts}/5)`)
  workHostRestartTimer = setTimeout(() => {
    workHostRestartTimer = null
    if (shuttingDown) return
    void startWorkHost().catch((error) => {
      console.error(`[openlink] Work Host restart failed: ${error instanceof Error ? error.message : String(error)}`)
      if (workHost && workHost.exitCode === null && workHost.signalCode === null) workHost.kill('SIGKILL')
    })
  }, delay)
  workHostRestartTimer.unref?.()
}

function launchWorkHost() {
  const child = run(process.execPath, ['dist/host.mjs'], { cwd: workHostDirectory, env: workHostEnvironment })
  child.once('exit', (code) => {
    if (shuttingDown) return
    if (workHost !== child) return
    workHost = null
    scheduleWorkHostRestart(code)
  })
  return child
}

async function startWorkHost() {
  workHost = launchWorkHost()
  await waitForHealth(workHostUrl, workHost, 'Work Host', '/health', undefined, {
    Authorization: `Bearer ${workHostApiToken}`,
  })
  const healthyTimer = setTimeout(() => {
    workHostRestartAttempts = 0
  }, 60_000)
  healthyTimer.unref?.()
}

await startWorkHost()
const desktopGatewayProxyUrl = 'http://127.0.0.1:43125'
let desktopGatewayProxy = null
try {
  const response = await fetch(`${desktopGatewayProxyUrl}/healthz`, { signal: AbortSignal.timeout(1_500) })
  if (!response.ok) throw new Error('Gateway proxy health check failed')
} catch {
  desktopGatewayProxy = run(process.execPath, ['scripts/desktop-gateway-proxy.mjs'], {
    cwd: root,
    env: {
      ...serviceEnvironment,
      OPENLINK_DESKTOP_GATEWAY_PROXY_HOST: process.env.OPENLINK_DESKTOP_GATEWAY_PROXY_HOST || '0.0.0.0',
    },
  })
  await waitForHealth(desktopGatewayProxyUrl, desktopGatewayProxy, 'Desktop Gateway Proxy')
}
const desktopAgentHost = run(process.execPath, ['dist/src/desktop-main.js'], { cwd: agentHostDirectory, env: serviceEnvironment })
await waitForHealth(desktopAgentHostUrl, desktopAgentHost, 'Desktop Agent Host')
const next = run('npm', ['run', mode === 'production' ? 'start:web' : 'dev:web'], { cwd: webRootPath, env: webEnvironment })
// Studio is served on a second port of the same `localhost` host so its
// SameSite cookie flows into the embedding iframe (same host => same site,
// ports are not part of the site). See scripts/studio-origin-proxy.mjs.
const studioOrigin = run(process.execPath, ['scripts/studio-origin-proxy.mjs'], { cwd: root, env: { ...serviceEnvironment, OPENLINK_WEB_PORT: webPort } })

async function stop(child, signal, timeoutMs = 10_000) {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill(signal)
  await Promise.race([
    new Promise((resolveExit) => child.once('exit', resolveExit)),
    new Promise((resolveTimeout) => setTimeout(resolveTimeout, timeoutMs)),
  ])
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
}

async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  // Keep the dependency order explicit. Agent Host owns Project VM,
  // OpenSandbox and browser-session cleanup; killing Browser Host alongside
  // it can make those DELETEs fail. The previous 10-second parallel shutdown
  // also routinely SIGKILLed a host while a VM was still being stopped.
  await stop(next, signal, 15_000).catch(() => undefined)
  await stop(studioOrigin, signal, 5_000).catch(() => undefined)
  await stop(desktopAgentHost, signal, 30_000).catch(() => undefined)
  if (desktopGatewayProxy) await stop(desktopGatewayProxy, signal, 5_000).catch(() => undefined)
  await stop(agentHost, signal, 120_000).catch(() => undefined)
  if (workHostRestartTimer) {
    clearTimeout(workHostRestartTimer)
    workHostRestartTimer = null
  }
  if (workHost) await stop(workHost, signal, 30_000).catch(() => undefined)
  if (knowledgeService) await stop(knowledgeService, signal, 30_000).catch(() => undefined)
  await stop(browserHost, signal, 30_000).catch(() => undefined)
  if (runtimeMode === 'local') await stopZero().catch(() => undefined)
}

process.once('SIGINT', () => { void shutdown('SIGINT').finally(() => process.exit(0)) })
process.once('SIGTERM', () => { void shutdown('SIGTERM').finally(() => process.exit(0)) })
next.once('exit', (code) => {
  if (!shuttingDown) void shutdown('SIGTERM').finally(() => process.exit(code ?? 0))
})
agentHost.once('exit', (code) => {
  if (!shuttingDown) void shutdown('SIGTERM').finally(() => process.exit(code ?? 1))
})
desktopAgentHost.once('exit', (code) => {
  if (!shuttingDown) void shutdown('SIGTERM').finally(() => process.exit(code ?? 1))
})
desktopGatewayProxy?.once('exit', (code) => {
  if (!shuttingDown) void shutdown('SIGTERM').finally(() => process.exit(code ?? 1))
})
browserHost.once('exit', (code) => {
  if (!shuttingDown) void shutdown('SIGTERM').finally(() => process.exit(code ?? 1))
})
knowledgeService?.once('exit', (code) => {
  if (!shuttingDown) void shutdown('SIGTERM').finally(() => process.exit(code ?? 1))
})
