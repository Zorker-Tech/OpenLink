import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const token = randomUUID()
const remembered = 'The fixture launch label is Purple Finch.'
const later = 'What launch label did I provide?'
let observedHistory = false
const upstream = createServer((request, response) => {
  void (async () => {
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ object: 'list', data: [{ id: 'fixture', object: 'model' }] }))
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { messages } = JSON.parse(Buffer.concat(chunks).toString())
    const contains = (role, text) => messages.some(message => message.role === role && JSON.stringify(message.content).includes(text))
    if (contains('user', later)) observedHistory = contains('user', remembered) && contains('assistant', 'I saved that detail.')
    const text = observedHistory ? 'Purple Finch' : 'I saved that detail.'
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const choice of [{ delta: { role: 'assistant', content: text }, finish_reason: null }, { delta: {}, finish_reason: 'stop' }]) {
      response.write('data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, ...choice }] }) + '\n\n')
    }
    response.end('data: [DONE]\n\n')
  })().catch(error => { console.error(error); response.destroy() })
})
const listen = async server => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}
const modelPort = await listen(upstream)
const probe = createServer()
const workerPort = await listen(probe)
await new Promise(resolve => probe.close(resolve))
const root = await mkdtemp(join(tmpdir(), 'openlink-bot-session-resume-'))
const workspace = join(root, 'workspace')
await mkdir(workspace)
const origin = 'http://127.0.0.1:' + workerPort
let child
let exited
let errors

async function start() {
  errors = ''
  child = spawn(process.execPath, [fileURLToPath(new URL('../dist/main.js', import.meta.url))], {
    env: {
      HOME: root, PATH: process.env.PATH,
      OPENLINK_AGENT_WORKER_TOKEN: token, OPENLINK_AGENT_WORKER_HOST: '127.0.0.1',
      OPENLINK_AGENT_WORKER_PORT: String(workerPort), OPENLINK_AGENT_WORKSPACE_ROOT: workspace,
      OPENLINK_AGENT_SESSION_ROOT: join(root, 'session'), OPENLINK_AGENT_MODEL: 'fixture-provider/fixture',
      OPENLINK_PROVIDER_ID: 'fixture-provider', OPENLINK_PROVIDER_API_KEY: token,
      OPENLINK_PROVIDER_BASE_URL: 'http://127.0.0.1:' + modelPort + '/v1', OPENLINK_AGENT_BOT_MODE: '1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  exited = new Promise(resolve => child.once('exit', resolve))
  child.stderr.on('data', chunk => { errors += String(chunk) })
  for (let attempt = 0; attempt < 60 && child.exitCode === null; attempt++) {
    if ((await fetch(origin + '/healthz', { signal: AbortSignal.timeout(300) }).catch(() => null))?.ok) return
    await delay(100)
  }
  throw new Error(`Pi worker did not start: ${errors}`)
}

async function stop() {
  if (!child || child.exitCode !== null) return
  child.kill('SIGTERM')
  await Promise.race([exited, delay(2_000)])
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await exited
  }
}

async function run(message) {
  const response = await fetch(origin + '/v1/events', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }), signal: AbortSignal.timeout(12_000),
  })
  assert.equal(response.status, 200)
  return response.text()
}

try {
  await start()
  assert.match(await run(remembered), /I saved that detail/)
  await stop()
  await start()
  assert.match(await run(later), /Purple Finch/)
  assert.equal(observedHistory, true)
  console.log('Pi continued the saved direct conversation after replacing the Worker process.')
} finally {
  await stop()
  await new Promise(resolve => upstream.close(resolve))
  await rm(root, { recursive: true, force: true })
}
