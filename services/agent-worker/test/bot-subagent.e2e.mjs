import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = await mkdtemp(join(tmpdir(), 'bot-subagent-worker-'))
const work = join(root, 'workspace')
const parentPrompt = 'Delegate a review of the workspace.'
const delegatedPrompt = 'Read notes.txt and report the plan.'
const token = randomUUID()
const finding = 'The approved plan is in notes.txt.'
const observed = []
const errors = []
const model = createServer((request, response) => {
  void (async () => {
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ object: 'list', data: [{ id: 'fixture', object: 'model' }] }))
      return
    }
    const chunks = []
    for await (const part of request) chunks.push(part)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    const context = JSON.stringify(body.messages)
    const child = context.includes(delegatedPrompt) && !context.includes(parentPrompt)
    const tools = body.tools.map(tool => tool.function.name).sort()
    const toolResult = body.messages.find(message => message.role === 'tool')
    let answer
    if (child) {
      assert.deepEqual(tools, ['list_workspace', 'read_workspace_text'])
      observed.push('child')
      if (toolResult) {
        assert.match(JSON.stringify(toolResult), /The approved plan is rollout B/)
        answer = finding
      }
    } else {
      assert(context.includes(parentPrompt))
      assert(tools.includes('ManageSubagent'))
      observed.push('parent')
      if (toolResult) {
        assert.match(JSON.stringify(toolResult), /Verified end result/)
        answer = 'The task is delegated.'
      }
    }
    const delta = answer ? { role: 'assistant', content: answer } : { role: 'assistant', tool_calls: [{
      index: 0, id: child ? 'child-read' : 'delegate-task', type: 'function',
      function: child ? { name: 'read_workspace_text', arguments: JSON.stringify({ path: 'notes.txt' }) }
        : { name: 'ManageSubagent', arguments: JSON.stringify({ action: 'start', title: 'Review', task: delegatedPrompt }) },
    }] }
    const template = { id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture' }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: answer ? 'stop' : 'tool_calls' }]) {
      response.write('data: ' + JSON.stringify({ ...template, choices: [{ index: 0, ...choice }] }) + '\n\n')
    }
    response.end('data: [DONE]\n\n')
  })().catch(error => {
    errors.push(error)
    response.destroy()
  })
})
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
const providerPort = await listen(model)
const probe = createServer()
const port = await listen(probe)
await new Promise(resolve => probe.close(resolve))
await mkdir(work)
await writeFile(join(work, 'notes.txt'), 'The approved plan is rollout B.')
await writeFile(join(root, 'secret.txt'), 'Outside the workspace')
await symlink(join(root, 'secret.txt'), join(work, 'link.txt'))

const worker = spawn(process.execPath, [fileURLToPath(new URL('../dist/main.js', import.meta.url))], {
  env: {
    HOME: root, PATH: process.env.PATH, OPENLINK_AGENT_WORKER_TOKEN: token,
    OPENLINK_AGENT_WORKER_HOST: '127.0.0.1', OPENLINK_AGENT_WORKER_PORT: String(port),
    OPENLINK_AGENT_WORKSPACE_ROOT: work, OPENLINK_AGENT_SESSION_ROOT: join(root, 'session'),
    OPENLINK_AGENT_MODEL: 'fixture-provider/fixture', OPENLINK_PROVIDER_ID: 'fixture-provider',
    OPENLINK_PROVIDER_API_KEY: token, OPENLINK_PROVIDER_BASE_URL: 'http://127.0.0.1:' + providerPort + '/v1',
    OPENLINK_AGENT_BOT_MODE: '1',
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
const exited = new Promise(resolve => worker.once('exit', resolve))
worker.stderr.on('data', chunk => errors.push(String(chunk)))
const base = 'http://127.0.0.1:' + port
const post = (path, body, bearer = token) => fetch(base + path, {
  method: 'POST', headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
  body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
})

async function* frames(response) {
  assert.equal(response.status, 200)
  let pending = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split('\n')
    pending = lines.pop()
    for (const line of lines) if (line) yield JSON.parse(line)
  }
  if (pending) yield JSON.parse(pending)
}

try {
  const { listSubagentWorkspace, readSubagentWorkspaceText } = await import('../dist/bot-subagent-workspace.js')
  assert.deepEqual(await listSubagentWorkspace(work, '.'), ['notes.txt'])
  await assert.rejects(readSubagentWorkspaceText(work, 'link.txt'))
  await assert.rejects(readSubagentWorkspaceText(work, '../secret.txt'))

  let ready = false
  for (let count = 0; count < 60 && !ready; count += 1) {
    ready = Boolean((await fetch(base + '/healthz').catch(() => null))?.ok)
    if (!ready) await delay(100)
  }
  assert(ready, errors.join('\n'))
  assert.equal((await post('/v1/subagents/run', { task: delegatedPrompt }, 'unexpected-token')).status, 403)
  let delivered = false
  for await (const event of frames(await post('/v1/events', { message: parentPrompt }))) {
    if (event.type !== 'openlink_bot_management') continue
    assert.deepEqual(event.parameters, { action: 'start', title: 'Review', task: delegatedPrompt, kind: 'subagent' })
    const child = []
    for await (const frame of frames(await post('/v1/subagents/run', { task: delegatedPrompt }))) child.push(frame)
    assert.deepEqual(child.map(frame => frame.type), ['step', 'step', 'result'])
    assert.deepEqual(child.slice(0, 2).map(frame => [frame.name, frame.status]), [['read_workspace_text', 'pending'], ['read_workspace_text', 'done']])
    assert.equal(child[2].text, finding)
    assert((await post('/v1/management/resolve', { id: event.id, result: { status: 'done', result: 'Verified end result' } })).ok)
    delivered = true
  }
  assert(delivered)
  assert.deepEqual(observed, ['parent', 'child', 'child', 'parent'])
  assert.deepEqual(errors, [])
  console.log('Pi ran an isolated read-only subagent while the parent awaited its result.')
} finally {
  worker.kill('SIGTERM')
  await Promise.race([exited, delay(2000)])
  model.close()
  await rm(root, { recursive: true, force: true })
}
