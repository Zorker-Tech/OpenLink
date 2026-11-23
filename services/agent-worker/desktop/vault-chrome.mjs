import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { chown, chmod, lstat, mkdir, unlink } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const socketPath = '/run/openlink-vault-chrome/fill.sock'
const profileRoot = '/var/lib/openlink/bot-chrome'
const requestLimit = 32_768
const outcomes = new Set(['filled', 'form-unavailable', 'page-changed', 'unavailable', 'invalid'])

class ChromePipe extends EventEmitter {
  constructor(child) {
    super()
    this.child = child
    this.calls = new Map()
    this.nextId = 0
    this.closed = false
    let buffer = ''
    const close = () => this.close()
    child.on('error', close)
    child.on('exit', close)
    child.stdio[3].on('error', close)
    child.stdio[4].on('error', close)
    child.stdio[4].on('end', close)
    child.stdio[4].setEncoding('utf8').on('data', chunk => {
      buffer += chunk
      if (buffer.length > 1_000_000) return this.close()
      let boundary
      while ((boundary = buffer.indexOf('\0')) >= 0) {
        const line = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 1)
        try {
          const message = JSON.parse(line)
          if (message.id != null) this.calls.get(message.id)?.(message)
          else this.emit('protocol', message)
        } catch {
          this.close()
          break
        }
      }
    })
  }

  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error('Chrome connection closed'))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const done = (message) => {
        clearTimeout(timer)
        this.calls.delete(id)
        if (!message || message.error) reject(new Error('Chrome command failed'))
        else resolve(message.result)
      }
      const timer = setTimeout(done, 8_000)
      this.calls.set(id, done)
      this.child.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0')
    })
  }

  close() {
    if (this.closed) return
    this.closed = true
    for (const done of this.calls.values()) done()
    if (!this.stopping) this.child.kill()
  }

  async stop() {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return
    this.stopping = true
    const exited = new Promise(resolve => this.child.once('exit', resolve))
    void this.send('Browser.close').catch(() => undefined)
    const stopped = await Promise.race([exited.then(() => true), delay(3_000, false, { ref: false })])
    if (!stopped) this.child.kill()
  }
}

function exactHttpsOrigin(value) {
  if (typeof value !== 'string' || value.length > 2_048) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.origin : null
  } catch {
    return null
  }
}

function fillRequest(input) {
  if (typeof input?.botId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(input.botId)
    || typeof input.origin !== 'string' || exactHttpsOrigin(input.origin) !== input.origin
    || exactHttpsOrigin(input.url) !== input.origin
    || typeof input.username !== 'string' || input.username.length > 256
    || typeof input.password !== 'string' || !input.password.length || input.password.length > 4096) return null
  const url = new URL(input.url)
  return { botId: input.botId, origin: input.origin, url: url.href, username: input.username, password: input.password }
}

// Runs in Chrome's isolated world. Its result is a status without page data.
function fillLogin(origin, credentials) {
  if (window.top !== window || location.origin !== origin || !window.isSecureContext) return 'page-changed'
  const visible = (input) => {
    const style = getComputedStyle(input)
    const rect = input.getBoundingClientRect()
    return input.isConnected && !input.matches(':disabled') && !input.readOnly
      && rect.width > 0 && rect.height > 0
      && style.visibility === 'visible' && style.display !== 'none'
      && !input.closest('[inert],[hidden]')
  }
  const passwords = [...document.querySelectorAll('input[type="password"]')].filter(visible)
  if (passwords.length !== 1) return 'form-unavailable'
  const [password] = passwords
  const form = password.form
  if (!form || password.autocomplete.split(/\s+/).includes('new-password') || password.value) return 'form-unavailable'
  const action = new URL(form.action, location.href)
  if (action.origin !== origin || action.username || action.password) return 'form-unavailable'
  const textFields = [...form.elements].filter(field => field instanceof HTMLInputElement
    && (field.type === 'text' || field.type === 'email' || field.type === 'tel') && visible(field))
  const usernameFields = textFields.filter(field => field.autocomplete.split(/\s+/).includes('username'))
  const candidates = usernameFields.length ? usernameFields : textFields
  if (credentials?.username && candidates.length !== 1) return 'form-unavailable'
  if (!credentials) return 'ready'

  const username = candidates[0]
  if (credentials.username && username.value && username.value !== credentials.username) return 'form-unavailable'
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  const changed = []
  if (credentials.username && username.value !== credentials.username) {
    setter.call(username, credentials.username)
    changed.push(username)
  }
  setter.call(password, credentials.password)
  changed.push(password)
  for (const field of changed) {
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
  }
  return 'filled'
}

async function fillOnChrome(chrome, input, signal) {
  const { targetInfos } = await chrome.send('Target.getTargets')
  const existing = targetInfos.find(target => target.type === 'page' && target.url === input.url)
  const blank = targetInfos.find(target => target.type === 'page' && target.url === 'about:blank' && !target.attached)
  const targetId = existing?.targetId ?? blank?.targetId ?? (await chrome.send('Target.createTarget', { url: 'about:blank' })).targetId
  const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true })
  const worldName = 'openlink-vault-' + randomUUID()
  let context
  let securityState
  const receive = event => {
    if (event.sessionId !== sessionId) return
    if (event.method === 'Security.visibleSecurityStateChanged') securityState = event.params.visibleSecurityState.securityState
    if (event.method === 'Runtime.executionContextCreated' && event.params.context.name === worldName) {
      context = event.params.context
    }
  }
  chrome.on('protocol', receive)
  try {
    await chrome.send('Page.enable', {}, sessionId)
    await chrome.send('Security.enable', {}, sessionId)
    if (!existing) {
      const navigated = await chrome.send('Page.navigate', { url: input.url }, sessionId)
      if (navigated.errorText) return 'page-changed'
    }
    let frame
    for (let attempt = 0; attempt < 40; attempt += 1) {
      frame = (await chrome.send('Page.getFrameTree', {}, sessionId)).frameTree.frame
      if (frame.url !== 'about:blank') break
      await delay(100)
    }
    if (exactHttpsOrigin(frame.url) !== input.origin || frame.unreachableUrl || frame.securityOrigin !== input.origin) return 'page-changed'

    await chrome.send('Runtime.enable', {}, sessionId)
    await chrome.send('Page.createIsolatedWorld', { frameId: frame.id, worldName }, sessionId)
    if (!context?.uniqueId || context.auxData?.frameId !== frame.id) return 'page-changed'
    const uniqueContextId = context.uniqueId
    const invoke = async (...values) => {
      const result = await chrome.send('Runtime.callFunctionOn', {
        functionDeclaration: fillLogin.toString(),
        uniqueContextId,
        arguments: values.map(value => ({ value })),
        returnByValue: true,
        silent: true,
      }, sessionId)
      return result.exceptionDetails ? 'unavailable' : result.result.value
    }
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const status = await invoke(input.origin)
      if (status === 'ready') {
        if (signal.aborted) return 'unavailable'
        if (securityState !== 'secure') return 'page-changed'
        const outcome = await invoke(input.origin, { username: input.username, password: input.password })
        if (outcome === 'filled') await chrome.send('Page.bringToFront', {}, sessionId).catch(() => undefined)
        return outcomes.has(outcome) ? outcome : 'unavailable'
      }
      if (status !== 'form-unavailable') return outcomes.has(status) ? status : 'unavailable'
      await delay(125)
    }
    return 'form-unavailable'
  } catch {
    return 'page-changed'
  } finally {
    chrome.off('protocol', receive)
    await chrome.send('Target.detachFromTarget', { sessionId }).catch(() => undefined)
  }
}

async function privateDirectory(path, owner, mode) {
  await mkdir(path, { recursive: true, mode })
  const info = await lstat(path)
  if (!info.isDirectory() || info.uid !== owner || (info.mode & 0o777) !== mode) {
    throw new Error('Invalid Chrome service directory')
  }
}

export async function createVaultChromeService(options) {
  const owner = process.getuid()
  const { executable, profiles, socket, chromeArgs = [], chromeIdentity } = options
  await privateDirectory(dirname(socket), owner, 0o700)
  await privateDirectory(profiles, owner, 0o711)
  const browsers = new Map()
  const shutdown = new AbortController()
  async function browserFor(botId) {
    const profile = join(profiles, botId)
    const uid = chromeIdentity?.uid ?? owner
    try {
      await mkdir(profile, { mode: 0o700 })
      if (chromeIdentity) await chown(profile, uid, chromeIdentity.gid)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    await privateDirectory(profile, uid, 0o700)
    const child = spawn(executable, [
      '--remote-debugging-pipe', '--user-data-dir=' + profile,
      '--no-first-run', '--no-default-browser-check', ...chromeArgs, 'about:blank',
    ], { ...chromeIdentity, env: options.chromeEnv, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
    const chrome = new ChromePipe(child)
    try {
      await chrome.send('Browser.getVersion')
      return chrome
    } catch (error) {
      chrome.close()
      throw error
    }
  }

  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/fill') return res.writeHead(404).end()
    if (req.headers['content-type'] !== 'application/json') return res.writeHead(415).end()
    let input
    try { input = fillRequest(await readInput(req)) } catch {}
    if (!input) return res.writeHead(400).end(JSON.stringify({ outcome: 'invalid' }))
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    const signal = AbortSignal.any([controller.signal, shutdown.signal])
    let browser = browsers.get(input.botId)
    if (!browser) {
      browser = { queue: Promise.resolve(), chrome: null }
      browsers.set(input.botId, browser)
    }
    const run = browser.queue.then(async () => {
      if (signal.aborted) return 'unavailable'
      if (!browser.chrome || browser.chrome.closed) browser.chrome = await browserFor(input.botId)
      return signal.aborted ? 'unavailable' : fillOnChrome(browser.chrome, input, signal)
    }).catch(() => 'unavailable')
    browser.queue = run
    const outcome = await run
    return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ outcome }))
  })
  await unlink(socket).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(socket, resolve))
  await chmod(socket, 0o600)
  return async () => {
    shutdown.abort()
    const stopped = new Promise(resolve => server.close(resolve))
    await Promise.all([...browsers.values()].map(browser => browser.queue))
    await Promise.all([...browsers.values()].map(browser => browser.chrome?.stop()))
    await stopped
  }
}

async function readInput(stream) {
  let size = 0
  const chunks = []
  for await (const chunk of stream) {
    size += chunk.length
    if (size > requestLimit) throw new Error('Vault request too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function sendToLocalService(input) {
  return new Promise((resolve, reject) => {
    const call = request({ socketPath, path: '/fill', method: 'POST', headers: { 'content-type': 'application/json' } }, async response => {
      try {
        const { outcome } = await readInput(response)
        resolve(outcomes.has(outcome) ? outcome : 'unavailable')
      } catch { resolve('unavailable') }
    })
    call.on('error', reject)
    call.setTimeout(30_000, () => call.destroy())
    call.end(JSON.stringify(input))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.getuid() !== 0) process.exit(1)
  if (process.argv[2] === 'serve') {
    const desktopVariables = ['HOME', 'DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS',
      'AT_SPI_BUS_ADDRESS', 'GTK_MODULES', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'WAYLAND_DISPLAY',
      'LIBGL_ALWAYS_SOFTWARE', 'LANG', 'PATH']
    const chromeEnv = { USER: 'openlink', LOGNAME: 'openlink' }
    for (const name of desktopVariables) {
      if (process.env[name] !== undefined) chromeEnv[name] = process.env[name]
    }
    const close = await createVaultChromeService({
      executable: '/usr/bin/google-chrome-stable', profiles: profileRoot, socket: socketPath,
      chromeIdentity: { uid: 1000, gid: 1000 },
      chromeEnv,
      chromeArgs: process.env.WAYLAND_DISPLAY ? ['--ozone-platform=wayland'] : [],
    })
    process.once('SIGINT', () => void close())
    process.once('SIGTERM', () => void close())
  } else if (process.argv[2] === 'fill') {
    let outcome = 'unavailable'
    try { outcome = await sendToLocalService(await readInput(process.stdin)) } catch {}
    process.stdout.write(JSON.stringify({ outcome }) + '\n')
  } else {
    process.exit(1)
  }
}
