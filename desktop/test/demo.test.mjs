import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createDemoRuntime } from '../../packages/openlink-demo/src/server.mjs'
import { startGateway } from '../src/main/gateway.mjs'

let rendererDir, demo, gateway
const api = '/api/desktop/v1'
const auth = '/api/openlink-zokerbase/auth/v1'
const control = '/__openlink/demo'
const json = (path, body, method = 'POST') => fetch(gateway.origin + path, {
  method, headers: { 'content-type': 'application/json', origin: gateway.origin },
  body: body === undefined ? undefined : JSON.stringify(body),
})
const get = (path) => fetch(gateway.origin + path).then((response) => response.json())
const replay = (step, reset = true) => json(control + '/replay', { step, reset }).then((response) => response.json())
const action = (action, input) => json(api + '/actions', { action, input }).then((response) => response.json())
const bootstrap = (path) => get(api + '/bootstrap/' + path)
const controlState = () => get(control + '/state')

before(async () => {
  rendererDir = await mkdtemp(join(tmpdir(), 'openlink-demo-test-'))
  await writeFile(join(rendererDir, 'index.html'), '<html><head></head><body>Test renderer</body></html>')
  demo = createDemoRuntime()
  gateway = await startGateway({ rendererDir, demo, port: 0, logger: {} })
})

after(async () => {
  demo?.close()
  await gateway?.close()
  if (rendererDir) await rm(rendererDir, { recursive: true, force: true })
})

test('the gateway enables Demo only when installed and serves its marker', async () => {
  assert.match(await fetch(gateway.origin).then((response) => response.text()), /name="openlink-demo" content="1"/)
  assert.equal((await fetch(gateway.origin + '/__openlink/health').then((response) => response.json())).upstream, null)
  const ordinaryGateway = await startGateway({ rendererDir, upstreamUrl: 'http://127.0.0.1:9', port: 0, logger: {} })
  try {
    assert.equal((await fetch(ordinaryGateway.origin + control + '/state')).status, 404)
    assert.doesNotMatch(await fetch(ordinaryGateway.origin).then((response) => response.text()), /name="openlink-demo"/)
  } finally {
    await ordinaryGateway.close()
  }
  assert.equal((await fetch(gateway.origin + control + '/replay', {
    method: 'POST', headers: { origin: 'https://foreign.example' }, body: '{}',
  })).status, 403)
})

test('email login and signup flow reuse auth wire contracts and replay reset', async () => {
  await replay('login')
  const { credentials } = await controlState()
  assert.equal((await bootstrap('app-entry')).redirect, '/login?next=%2Fapp')
  assert.equal((await json(auth + '/token?grant_type=password', { email: 'wrong@example.test', password: 'example' })).status, 400)
  const signedIn = await json(auth + '/token?grant_type=password', credentials).then((response) => response.json())
  assert.equal(signedIn.user.email, credentials.email)
  assert.match((await bootstrap('app-entry')).redirect, /\/app\/mira$/)
  await replay('register')
  const created = await json(auth + '/signup', { email: 'review@example.test', password: 'visual-review' }).then((response) => response.json())
  assert.equal(created.email, 'review@example.test')
  assert.equal((await controlState()).phase, 'confirmation')
  await fetch(gateway.origin + '/auth/confirm?token_hash=openlink-demo', { redirect: 'manual' })
  assert.equal((await controlState()).phase, 'nickname')
  assert.equal((await action('onboarding.saveNickname', { nickname: 'QA Reviewer' })).redirect, '/app/onboarding?step=organization')
  assert.ok((await action('organization.join', { joinCode: 'BAD' })).result.error)
  assert.match((await action('organization.join', { joinCode: credentials.inviteCode })).redirect, /atelier-north$/)
  assert.equal((await bootstrap('workspace/atelier-north')).nickname, 'QA Reviewer')
  await replay('workspace')
  assert.equal((await bootstrap('workspace/mira')).nickname, credentials.nickname)
})

test('Cloud mock sign-in can progress through service connection and project selection', async () => {
  const cloud = await replay('cloud-login')
  assert.match(cloud.path, /\/login/)
  assert.equal((await get(api + '/capabilities')).runtimeMode, 'cloud')
  await json(api + '/auth/hydite/exchange', {})
  await action('onboarding.saveNickname', { nickname: 'Cloud QA' })
  const { authorizationUrl } = await json('/api/platform/connections/start', { nextPath: '/app/onboarding?step=project' }).then((response) => response.json())
  assert.equal(new URL(authorizationUrl).origin, gateway.origin)
  await fetch(authorizationUrl, { redirect: 'manual' })
  const { cloudProjectSetup } = await bootstrap('onboarding')
  assert.equal(cloudProjectSetup.connectionState, 'active')
  assert.ok((await action('onboarding.selectCloudProject', {
    connectionId: cloudProjectSetup.connectionId, platformProjectRef: cloudProjectSetup.projects[0].id,
  })).redirect)
})

test('demo chat streams and reloads fixture updates alongside settings and knowledge', async () => {
  const { path } = await replay('chat')
  const [, user, , id] = path.split('/')
  const page = await bootstrap(`chat/${user}/${id}`)
  assert.ok(page.workspaceId)
  assert.ok(page.previewProjects.length)
  const response = await json('/api/chat/' + id + '/events', { message: 'Visual test' })
  assert.match(response.headers.get('content-type'), /ndjson/)
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.ok(events.some((event) => event.type === 'message.delta'))
  assert.equal(events.at(-1).type, 'session.completed')
  assert.equal((await bootstrap(`chat/${user}/${id}`)).initialEvents.at(-1).type, 'session.completed')
  const preferences = (await bootstrap('settings')).page.preferences
  await action('settings.savePreferences', { ...preferences, customInstructions: 'Review contrast.' })
  assert.equal((await bootstrap('settings')).page.preferences.customInstructions, 'Review contrast.')
  assert.ok((await get('/api/knowledge/documents')).documents.length)
})
