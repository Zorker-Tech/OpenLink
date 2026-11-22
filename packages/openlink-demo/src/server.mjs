import { createHash, randomUUID } from 'node:crypto'
import { performAction } from './actions.mjs'
import { bootstrap } from './bootstrap.mjs'
import { handleBots } from './bots.mjs'
import { handleChat } from './chat.mjs'
import { previewFrame, replay } from './contract.mjs'
import { handleKnowledge } from './knowledge.mjs'
import { appEntry, createDemoState, prepareStep, projectSummary } from './state.mjs'
import { createDemoTransports, desktopSessionUrl } from './transports.mjs'
import { previewDocument } from './preview.mjs'

const controlPath = '/__openlink/demo'
const desktopApi = '/api/desktop/v1'
const authApi = '/api/openlink-zokerbase/auth/v1'
const maxBody = 8 * 1024 * 1024
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')

class DemoRequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function user(state, confirmed = true) {
  return {
    id: state.data.account.id, aud: 'authenticated', role: 'authenticated', email: state.email,
    created_at: state.data.createdAt, ...(confirmed ? { email_confirmed_at: state.data.createdAt } : {}),
    user_metadata: { name: state.nickname }, app_metadata: { provider: 'email', providers: ['email'] },
  }
}

function session(state) {
  const exp = Math.floor(Date.now() / 1000) + 3600
  const account = user(state)
  return {
    access_token: encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: account.id, exp, aud: account.aud, iss: 'openlink-demo' }) + '.demo-fixture',
    refresh_token: randomUUID(), token_type: 'bearer', expires_in: 3600, expires_at: exp, user: account,
  }
}

function enter(state, phase, step) {
  state.phase = phase
  state.step = step
}

function authError(reply, code, msg, status = 400) {
  return reply({ code, msg, error_code: code, message: msg }, status)
}

async function authenticate(state, suffix, method, readBody, reply) {
  if (suffix === '/user' && method === 'GET') return state.phase === 'anonymous'
    ? authError(reply, 'session_not_found', 'Demo session is missing.', 401)
    : reply(user(state))
  if (method !== 'POST') return reply({ error: 'METHOD_NOT_ALLOWED' }, 405)
  if (suffix === '/logout') {
    enter(state, 'anonymous', state.mode === 'cloud' ? 'cloud-login' : 'login')
    return reply(undefined, 204)
  }
  if (suffix === '/token') {
    const body = await readBody()
    if (body.refresh_token && !['anonymous', 'confirmation'].includes(state.phase)) return reply(session(state))
    const qualifies = typeof body.email === 'string' && body.email.toLowerCase() === state.data.account.email.toLowerCase()
      && body.password === state.data.account.password
    if (!qualifies) return authError(reply, 'invalid_credentials', 'Invalid demo credentials. See the Demo panel for the sample account.')
    state.email = body.email
    enter(state, 'ready', 'workspace')
    return reply(session(state))
  }
  if (suffix === '/signup') {
    const body = await readBody()
    if (typeof body.email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email) || typeof body.password !== 'string' || body.password.length < 6) {
      return authError(reply, 'validation_failed', 'Enter a valid email address and at least six characters.')
    }
    state.email = body.email
    enter(state, 'confirmation', 'confirm')
    return reply(user(state, false))
  }
  return reply({ error: 'DEMO_AUTH_ROUTE_NOT_FOUND' }, 404)
}

export function createDemoRuntime({ native = false } = {}) {
  let state = createDemoState()
  const transports = createDemoTransports()

  async function handle(request, response, { origin, pathname, search, searchParams }) {
    const method = request.method ?? 'GET'
    const params = searchParams ?? new URLSearchParams(search)
    const json = (body, status = 200, headers = {}) => {
      response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8', ...headers })
      response.end(body === undefined ? undefined : JSON.stringify(body))
    }
    const missing = () => json({ error: { code: 'DEMO_ROUTE_NOT_FOUND', message: 'This demo record was not found.' } }, 404)
    const redirect = (path) => json({ redirect: path }, 409)
    const navigate = (path) => { response.writeHead(303, { location: path, 'cache-control': 'no-store' }); response.end() }
    let pendingBody
    const requestBody = () => pendingBody ??= (async () => {
      const chunks = []
      let size = 0
      for await (const chunk of request) {
        size += chunk.length
        if (size > maxBody) throw new DemoRequestError(413, 'Demo request is too large.')
        chunks.push(chunk)
      }
      return Buffer.concat(chunks)
    })()
    const readBody = async () => {
      if (method === 'GET' || method === 'HEAD') return {}
      const bytes = await requestBody()
      if (!bytes.length) return {}
      try {
        const value = JSON.parse(bytes.toString('utf8'))
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
        return value
      } catch {
        throw new DemoRequestError(400, 'Expected a JSON object.')
      }
    }
    const readForm = async () => new Response(await requestBody(), { headers: { 'content-type': request.headers['content-type'] ?? '' } }).formData()

    try {
      if (pathname === controlPath + '/state' && method === 'GET') {
        return json({
          version: state.data.version, step: state.step, mode: state.mode, phase: state.phase, connection: state.connection,
          credentials: state.data.account, steps: replay.steps.filter(({ nativeOnly }) => native || !nativeOnly).map(({ id, label, seed }) => ({ id, label, seed })),
        })
      }
      if (pathname === controlPath + '/replay' && method === 'POST') {
        const { step, reset } = await readBody()
        if (!native && replay.steps.some(({ id, nativeOnly }) => id === step && nativeOnly)) return missing()
        const next = reset === true ? createDemoState() : state
        const path = prepareStep(next, step ?? replay.start)
        if (!path) return missing()
        transports.reset()
        for (const stream of state.botStreams ?? []) stream.end()
        state = next
        return json({ path }, 200, reset ? { 'set-cookie': 'openlink-locale=; Max-Age=0; Path=/; SameSite=Strict' } : {})
      }
      if (pathname === controlPath + '/preview/code' && method === 'PUT') {
        if (state.phase !== 'ready') return json({ error: 'AUTH_REQUIRED' }, 401)
        const body = await readBody()
        if (typeof body.content !== 'string') return json({ error: 'INVALID_CONTENT' }, 400)
        state.data.preview.code.content = body.content
        return json({ ok: true })
      }
      if (pathname === controlPath + '/preview/code' && method === 'GET') return state.phase === 'ready' ? json(state.data.preview.code) : missing()
      if (pathname.startsWith(controlPath + '/preview/') && method === 'GET') {
        if (state.phase !== 'ready') return missing()
        const html = previewDocument(state, pathname, controlPath + '/preview/', params)
        if (!html) return missing()
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
        })
        return response.end(html)
      }
      if (pathname === '/auth/confirm' && method === 'GET') {
        if (state.phase !== 'confirmation' || params.get('token_hash') !== 'openlink-demo') return navigate('/login?error=auth_confirm')
        enter(state, 'nickname', 'nickname')
        return navigate('/app')
      }

      if (pathname.startsWith(authApi + '/')) return await authenticate(state, pathname.slice(authApi.length), method, readBody, json)
      if (pathname === desktopApi + '/auth/hydite/exchange' && method === 'POST' && state.mode === 'cloud') {
        enter(state, 'nickname', 'nickname')
        return json({ ok: true })
      }
      if (pathname === desktopApi + '/capabilities' && method === 'GET') {
        if (state.phase === 'setup') return json({ error: { code: 'DEMO_SETUP', message: 'Connect an OpenLink server' } }, 503)
        return json({
          apiVersion: 1, minDesktopVersion: '0.1.0', serverVersion: 'demo', runtimeMode: state.mode,
          features: ['demo.replay'], auth: state.mode === 'cloud' ? ['hydite'] : ['email-password'],
          publicConfig: {
            runtimeMode: state.mode, supabaseUrl: origin + '/api/openlink-zokerbase', supabasePublishableKey: 'demo-public',
            zorkerAppUrl: null, hydite: null,
          },
        })
      }
      if (pathname.startsWith(desktopApi + '/bootstrap/') && method === 'GET') {
        return bootstrap(state, pathname.slice((desktopApi + '/bootstrap/').length).split('/').map(decodeURIComponent), params, json, redirect, missing)
      }
      if (pathname === desktopApi + '/actions' && method === 'POST') {
        const { action, input } = await readBody()
        const outcome = performAction(state, action, input)
        if (!outcome) return missing()
        if (outcome.redirect) return json({ ok: true, redirect: outcome.redirect })
        if (outcome.locale) {
          return json({ ok: true, result: outcome.result }, 200, { 'set-cookie': 'openlink-locale=' + encodeURIComponent(outcome.locale) + '; Path=/; SameSite=Strict' })
        }
        return json({ ok: true, result: outcome.result })
      }
      if (pathname === '/api/platform/connections/start' && method === 'POST' && ['project', 'ready'].includes(state.phase)) {
        const body = await readBody()
        const nextPath = typeof body.nextPath === 'string' && /^\/(?![\/\\])/.test(body.nextPath) ? body.nextPath : '/settings'
        const url = new URL(controlPath + '/cloud-callback', origin)
        url.searchParams.set('next', nextPath)
        return json({ authorizationUrl: url.href })
      }
      if (pathname === controlPath + '/cloud-callback' && method === 'GET' && ['project', 'ready'].includes(state.phase)) {
        state.connection = 'active'
        if (state.phase === 'project') state.step = 'cloud-project'
        const nextPath = params.get('next')
        return navigate(nextPath && /^\/(?![\/\\])/.test(nextPath) ? nextPath : '/settings')
      }
      if (state.phase !== 'ready') return json({ error: { code: 'AUTH_REQUIRED' } }, 401)

      if (pathname.startsWith('/api/chat/')) {
        return await handleChat(state, pathname.slice('/api/chat/'.length).split('/'), params, method, readBody, json, missing, { origin, response, readForm })
      }
      if (pathname === '/api/bots' || pathname.startsWith('/api/bots/')) {
        return await handleBots(state, pathname.slice('/api/bots/'.length).split('/'), params, method, readBody, json, missing, { origin, response })
      }
      if (pathname.startsWith('/api/knowledge/')) return await handleKnowledge(state, pathname.slice('/api/knowledge/'.length).split('/'), params, method, readBody, json, missing)
      if (pathname === '/api/browser/preview-targets') return json({ targets: state.data.preview.targets })
      if (pathname === '/api/browser/sessions' && method === 'POST') return json(transports.createBrowser(state, await readBody(), origin))
      if (pathname.startsWith('/api/browser/sessions/') && method === 'DELETE') {
        transports.removeBrowser(pathname.slice('/api/browser/sessions/'.length))
        return json({ ok: true })
      }
      if (pathname === '/api/browser/preview-screenshot' && method === 'POST') {
        const revision = createHash('sha256').update(state.data.preview.code.content).digest('hex')
        return json({ image: { mimeType: 'image/jpeg', data: previewFrame.toString('base64') }, targetRevision: 'git-sha256:' + revision, targetRevisionReceipt: 'demo-frame-' + revision })
      }
      if (pathname === '/api/browser/preview-annotations') {
        if (method === 'GET') return json({ annotations: state.annotations.filter((item) => item.target_id === params.get('targetId') && item.project_id === params.get('projectId')) })
        if (method === 'POST') {
          const body = await readBody()
          if (typeof body.comment !== 'string' || !body.comment.trim() || !body.bounds || !body.viewport) return json({ error: { code: 'INVALID_ANNOTATION' } }, 400)
          const annotation = {
            id: typeof body.annotationId === 'string' ? body.annotationId : randomUUID(), project_id: body.projectId,
            target_id: body.targetId, target_revision: body.targetRevision, element_locator: body.locator,
            page_path: body.pagePath, element_selector: body.selector, element_label: body.label,
            bounds: body.bounds, viewport: body.viewport, comment: body.comment, created_at: new Date().toISOString(),
          }
          const index = state.annotations.findIndex(({ id }) => id === annotation.id)
          if (index === -1) state.annotations.push(annotation)
          else state.annotations[index] = annotation
          return json({ annotation }, 201)
        }
      }
      const screenshot = pathname.match(/^\/api\/browser\/preview-annotations\/([^/]+)\/screenshot$/)
      if (screenshot && method === 'GET' && state.annotations.some(({ id }) => id === screenshot[1])) {
        response.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' })
        return response.end(previewFrame)
      }
      if (pathname === '/api/desktop/sessions' && method === 'POST') return json({ desktopUrl: desktopSessionUrl(origin) })
      if (pathname === '/api/code-server/sessions' && method === 'POST') return json({ session: { url: origin + '/demo-source' } })
      if (pathname.endsWith('/project-runtimes')) {
        const projects = state.projects.filter(({ workspace_id }) => workspace_id === state.workspace.id)
        return json({ projects: projects.map((project) => projectSummary(state, project)) })
      }
      if (pathname === '/api/platform/connections' && method === 'GET') {
        return json({ connections: state.connection === 'disconnected' ? [] : [{ ...state.data.cloud.connection, state: state.connection }] })
      }
      if (pathname === '/api/platform/connections/' + state.data.cloud.connection.id) {
        if (method === 'GET') return json(state.connection === 'active'
          ? { connected: true, subject: state.data.cloud.connection.subject }
          : { connected: false, state: state.connection === 'disconnected' ? 'revoked' : state.connection })
        if (method === 'DELETE') {
          state.connection = 'disconnected'
          return json({ revoked: true, revocationPending: false })
        }
      }
      if (/^\/api\/platform\/projects\/[^/]+\/cloud$/.test(pathname)) {
        if (method !== 'GET') state.cloudProjectId = (await readBody()).projectId ?? state.data.cloud.projects[0].id
        return json({ link: state.cloudProjectId ? { projectId: state.cloudProjectId, connectionId: state.data.cloud.connection.id } : null, projects: state.data.cloud.projects })
      }
      return missing()
    } catch (error) {
      if (response.headersSent) return response.destroy()
      const status = error instanceof DemoRequestError ? error.status : 500
      return json({ error: { code: 'DEMO_REQUEST_FAILED', message: status === 500 ? 'Demo request failed.' : error.message } }, status)
    }
  }

  return {
    handle,
    isSetup() { return state.phase === 'setup' },
    upgrade(request, socket, head, context) { transports.upgrade(request, socket, head, context, state) },
    setMode(mode) {
      transports.reset()
      state = createDemoState(mode)
    },
    close() { transports.reset() },
  }
}
