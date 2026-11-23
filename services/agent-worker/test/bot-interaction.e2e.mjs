import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const fields = [
  { id: 'project', label: 'Project', kind: 'text', required: true },
  { id: 'stage', label: 'Stage', kind: 'select', options: ['Draft', 'Review'], required: true },
]
const vault = process.argv.includes('--vault')
const meeting = process.argv.includes('--meeting')
const skill = process.argv.includes('--skill')
const teachText = process.argv.includes('--teach-text')
const teach = teachText || process.argv.includes('--teach')
const skipHandoff = process.argv.includes('--handoff-skip')
const handoff = skipHandoff || process.argv.includes('--handoff')
const handoffInstruction = 'Choose your account on the prepared sign-in screen.'
const unwantedHandoffMessage = 'This message was planned before the handoff result.'
const skillName = 'Release review'
const skillHints = JSON.stringify({ id: 'release-review', name: skillName, description: 'Evaluate release notes.' })
const meetingId = randomUUID()
const vaultFill = process.argv.includes('--vault-fill')
const groupSpeech = process.argv.includes('--group-speech')
const speech = groupSpeech || process.argv.includes('--speech')
const groupAttachment = process.argv.includes('--group-attachment')
const groupForm = process.argv.includes('--group-form')
const attachment = groupAttachment || process.argv.includes('--attachment')
const uploadId = randomUUID()
const inputBytes = Buffer.from('A project note.')
const voiceText = 'Please check the launch schedule.'
const outputBytes = 'A deliverable.'

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return server.address().port
}

let resumed = false
const model = createServer((request, response) => {
  void (async () => {
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ object: 'list', data: [{ id: 'fixture', object: 'model' }] }))
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    assert.equal(body.tools.some(tool => tool.function?.name === 'SendVoiceMessage'), speech)
    assert.equal(body.tools.some(tool => tool.function?.name === 'UseBotSkill'), skill)
    assert.equal(body.tools.some(tool => tool.function?.name === 'SaveTaughtWorkflow'), teach)
    if (handoff) assert(body.tools.some(tool => tool.function?.name === 'RequestComputerHelp'))
    if (groupForm || teach) assert(!body.tools.some(tool => tool.function?.name === 'RequestComputerHelp'))
    if (teach) {
      assert.deepEqual(body.tools.map(tool => tool.function.name).sort(), ['AskUser', 'SaveTaughtWorkflow', 'SendMessage'])
      assert.equal(body.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('data:image/jpeg;base64,')), !teachText)
      if (teachText) assert(body.messages.some(message => message.role === 'system' && String(message.content).includes('cannot inspect the recording frames')))
    }
    assert.equal(body.messages.some(message => message.role === 'system' && String(message.content).includes(skillHints)), skill)
    if (attachment) {
      assert(body.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes(voiceText)))
    }
    if (groupAttachment) {
      assert(body.tools.some(tool => tool.function?.name === 'SendFile'))
      assert(!body.tools.some(tool => ['AskUser', 'RequestVaultLogin'].includes(tool.function?.name)))
    }
    if (groupForm) {
      assert(body.tools.some(tool => tool.function?.name === 'AskUser'))
      assert(!body.tools.some(tool => ['RequestVaultLogin', 'FillVaultLogin'].includes(tool.function?.name)))
    }
    if (vaultFill) assert(body.tools.some(tool => tool.function?.name === 'FillVaultLogin'))
    if (meeting) assert(body.tools.some(tool => tool.function?.name === 'ReadMeeting'))
    resumed = body.messages.some(message => message.role === 'tool' && (attachment
      ? String(message.content).includes('File attached.')
      : handoff ? String(message.content).includes(skipHandoff ? '"status":"not-completed"' : '"status":"returned"')
      : teach ? String(message.content).includes('"status":"saved"')
      : skill ? String(message.content).includes('Check the published release notes.')
      : meeting ? String(message.content).includes(voiceText)
      : speech ? String(message.content).includes('"status":"sent"')
        : vaultFill ? String(message.content).includes('"outcome":"filled"')
        : vault ? String(message.content).includes('"status":"saved"')
        : String(message.content).includes('Launch plan') && String(message.content).includes('Review')))
    const call = {
      index: 0, id: 'call_form_fixture', type: 'function',
      function: attachment ? { name: 'SendFile', arguments: JSON.stringify({ path: 'output.txt' }) }
        : skill ? { name: 'UseBotSkill', arguments: JSON.stringify({ action: 'read', id: 'release-review' }) }
        : teach ? { name: 'SaveTaughtWorkflow', arguments: JSON.stringify({ name: 'Release review', description: 'Review a release.', body: 'Open the release notes and verify checks.' }) }
        : handoff ? { name: 'RequestComputerHelp', arguments: JSON.stringify({ instruction: handoffInstruction }) }
        : meeting ? { name: 'ReadMeeting', arguments: JSON.stringify({ meetingId, index: 0 }) }
        : speech ? { name: 'SendVoiceMessage', arguments: JSON.stringify({ message: voiceText }) }
        : vaultFill
        ? { name: 'FillVaultLogin', arguments: JSON.stringify({ url: 'https://example.com/signin' }) }
        : vault
        ? { name: 'RequestVaultLogin', arguments: JSON.stringify({ name: 'Example', origin: 'https://example.com' }) }
        : { name: 'AskUser', arguments: JSON.stringify({ title: 'Project details', mode: 'form', fields }) },
    }
    const template = { id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture' }
    const toolCalls = handoff ? [call, { index: 1, id: 'call_handoff_before_return', type: 'function', function: {
      name: 'SendMessage', arguments: JSON.stringify({ message: unwantedHandoffMessage }),
    } }] : [call]
    const first = resumed ? { role: 'assistant', content: 'I received the result.' } : { role: 'assistant', tool_calls: toolCalls }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    for (const choice of [{ delta: first, finish_reason: null }, { delta: {}, finish_reason: resumed ? 'stop' : 'tool_calls' }]) {
      response.write('data: ' + JSON.stringify({ ...template, choices: [{ index: 0, ...choice }] }) + '\n\n')
    }
    response.end('data: [DONE]\n\n')
  })().catch(error => {
    console.error(error)
    response.destroy()
  })
})
const upstream = await listen(model)
const probe = createServer()
const port = await listen(probe)
await new Promise(resolve => probe.close(resolve))

const root = await mkdtemp(join(tmpdir(), 'openlink-form-smoke-'))
const workspace = join(root, 'workspace')
await mkdir(workspace)
if (attachment) await writeFile(join(workspace, 'output.txt'), outputBytes)
const token = randomUUID()
const origin = 'http://127.0.0.1:' + port
const worker = spawn(process.execPath, [fileURLToPath(new URL('../dist/main.js', import.meta.url))], {
  env: {
    HOME: root, PATH: process.env.PATH,
    OPENLINK_AGENT_WORKER_TOKEN: token,
    OPENLINK_AGENT_WORKER_HOST: '127.0.0.1',
    OPENLINK_AGENT_WORKER_PORT: String(port),
    OPENLINK_AGENT_WORKSPACE_ROOT: workspace,
    OPENLINK_AGENT_SESSION_ROOT: join(root, 'session'),
    OPENLINK_AGENT_MODEL: 'fixture-provider/fixture',
    OPENLINK_PROVIDER_ID: 'fixture-provider',
    OPENLINK_PROVIDER_API_KEY: token,
    OPENLINK_PROVIDER_BASE_URL: 'http://127.0.0.1:' + upstream + '/v1',
    ...(teach && !teachText ? { OPENLINK_PROVIDER_MODEL_CONFIG: JSON.stringify({ id: 'fixture', api: 'openai-completions', input: ['text', 'image'] }) } : {}),
    OPENLINK_AGENT_BOT_MODE: '1',
    ...(handoff ? { OPENLINK_AGENT_TURN_IDLE_TIMEOUT_MS: '1000' } : {}),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
const exited = new Promise(resolve => worker.once('exit', resolve))
let errors = ''
worker.stderr.on('data', chunk => { errors += chunk.toString() })

try {
  let ready = false
  for (let attempt = 0; attempt < 60; attempt++) {
    if (worker.exitCode !== null) break
    ready = Boolean((await fetch(origin + '/healthz', { signal: AbortSignal.timeout(300) }).catch(() => null))?.ok)
    if (ready) break
    await delay(100)
  }
  assert(ready, errors.slice(-1200))

  const post = (path, body) => fetch(origin + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  })
  const interactionPath = groupForm ? '/v1/group/extension-ui-response' : '/v1/extension-ui-response'
  if (skill) {
    const response = await fetch(origin + '/v1/resources?scope=skill', { headers: { Authorization: 'Bearer ' + token } })
    assert.equal(response.status, 200)
    assert((await response.json()).skills.some(entry => entry.name === 'skill-authoring'))
  }
  const response = await post(groupAttachment || groupForm || groupSpeech ? '/v1/group/events' : '/v1/events', attachment ? {
    message: 'Read the note and send me output.txt.',
    ...(groupAttachment ? { groupFiles: true } : {}),
    attachments: [
      { type: 'file', uploadId, batchId: randomUUID(), filename: 'note.txt', mediaType: 'text/plain',
        sizeBytes: inputBytes.length, sha256: createHash('sha256').update(inputBytes).digest('hex'), contentBase64: inputBytes.toString('base64') },
      { type: 'text', mediaType: 'text/plain', filename: 'Voice message transcription', text: voiceText },
    ],
  } : teach ? {
    message: 'Learn this release review procedure.', teachWorkflow: true,
    attachments: [{ type: 'image', mediaType: 'image/jpeg', url: 'data:image/jpeg;base64,/9j/2Q==' }],
  } : { message: handoff ? 'Let me choose my account in the computer.' : skill ? 'Read the release review skill.' : meeting ? 'Read the meeting ' + meetingId : speech ? 'Please send a voice reply.' : vaultFill ? 'Use the authorized login.' : vault ? 'Let me save this website login.' : 'Ask for project details in a form.', ...(groupForm ? { groupQuestions: true, teachWorkflow: true } : {}), ...(skill || groupForm ? { skillTools: true, skillHints } : {}), ...(speech ? { speechTool: true } : {}), ...(groupSpeech ? { groupFiles: true } : {}) })
  assert.equal(response.status, 200)
  let pending = ''
  let asked = false
  let answered = false
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split('\n')
    pending = lines.pop()
    for (const line of lines) {
      if (!line) continue
      const event = JSON.parse(line)
      if (handoff && event.type === 'send-message') assert.notEqual(event.message?.content, unwantedHandoffMessage)
      if (handoff && event.type === 'extension_ui_request' && event.method === 'computer-handoff') {
        assert.equal(event.message, handoffInstruction)
        asked = true
        assert.equal((await post('/v1/group/events', { message: 'Attempt to use the desktop in a group.' })).status, 409)
        assert.equal((await post('/v1/extension-ui-response', { id: event.id, value: 'unexpected reply' })).status, 400)
        await delay(1_250)
        answered = (await post('/v1/extension-ui-response', { id: event.id, computerHandoff: true, ...(skipHandoff ? { cancelled: true } : { confirmed: true }) })).ok
        assert.equal((await post('/v1/extension-ui-response', { id: event.id, computerHandoff: true, confirmed: true })).status, 410)
      }
      if (event.type === 'extension_ui_request' && event.method === (vault ? 'vault-login' : 'form')) {
        asked = true
        if (groupForm) {
          assert.equal(event.groupQuestion, true)
          const direct = await post('/v1/extension-ui-response', { id: event.id, value: JSON.stringify({ project: 'Launch plan', stage: 'Review' }) })
          assert.equal(direct.status, 400)
        }
        if (vault) assert.equal(event.origin, 'https://example.com')
        else assert.deepEqual(event.fields, fields)
        const invalid = await post(interactionPath, vault
          ? { id: event.id, confirmed: true }
          : { id: event.id, value: JSON.stringify({ project: 'Launch plan', stage: 'Invalid' }) })
        assert.equal(invalid.status, 400)
        const valid = await post(interactionPath, vault
          ? { id: event.id, vaultSaved: true }
          : { id: event.id, value: JSON.stringify({ project: 'Launch plan', stage: 'Review' }) })
        assert(valid.ok)
      }
      if (event.type === 'openlink_confirmation_resolved') {
        assert(!Object.hasOwn(event, 'value'))
        answered = true
      }
      if (attachment && event.type === 'openlink_bot_management' && event.parameters?.kind === 'attachment') {
        asked = true
        assert.equal(event.parameters.filename, 'output.txt')
        assert.equal(Buffer.from(event.parameters.contentBase64, 'base64').toString(), outputBytes)
        const accepted = await post(groupAttachment ? '/v1/group/management/resolve' : '/v1/management/resolve', { id: event.id, result: { attached: true } })
        assert(accepted.ok)
        answered = true
      }
      if (vaultFill && event.type === 'openlink_bot_management' && event.parameters?.kind === 'vault-fill') {
        assert.deepEqual(event.parameters, { kind: 'vault-fill', url: 'https://example.com/signin' })
        asked = true
        const accepted = await post('/v1/management/resolve', { id: event.id, result: { outcome: 'filled' } })
        assert(accepted.ok)
        answered = true
      }
      if (speech && event.type === 'openlink_bot_management' && event.parameters?.kind === 'speech') {
        assert.deepEqual(event.parameters, { kind: 'speech', message: voiceText })
        asked = true
        const path = groupSpeech ? '/v1/group/management/resolve' : '/v1/management/resolve'
        answered = (await post(path, { id: event.id, result: { status: 'sent' } })).ok
      }
      if (meeting && event.type === 'openlink_bot_management' && event.parameters?.kind === 'meeting-read') {
        assert.deepEqual(event.parameters, { kind: 'meeting-read', meetingId, index: 0 })
        asked = true
        answered = (await post('/v1/management/resolve', {
          id: event.id, result: { status: 'done', speech: { status: 'transcribed', text: voiceText } },
        })).ok
      }
      if (skill && event.type === 'openlink_bot_management' && event.parameters?.kind === 'bot-skill') {
        assert.deepEqual(event.parameters, { kind: 'bot-skill', action: 'read', id: 'release-review' })
        asked = true
        answered = (await post('/v1/management/resolve', {
          id: event.id, result: { status: 'ok', name: skillName, instructions: 'Check the published release notes.' },
        })).ok
      }
      if (teach && event.type === 'openlink_bot_management' && event.parameters?.kind === 'teach-workflow') {
        assert.equal(event.parameters.name, 'Release review')
        asked = true
        answered = (await post('/v1/management/resolve', { id: event.id, result: { status: 'saved', workflow: { id: 'release-review' } } })).ok
      }
    }
  }
  assert(asked && answered && resumed, 'Expected the model turn to resume after tool delivery')
  if (attachment) assert.deepEqual(await readFile(join(workspace, '.openlink', 'uploads', uploadId, 'note.txt')), inputBytes)
  console.log(handoff ? `Pi resumed from a ${skipHandoff ? 'skipped' : 'completed'} computer handoff without running queued tools.` : teach ? `Pi used the restricted workflow-save tool with ${teachText ? 'text-only evidence' : 'demonstration images'}.` : skill ? 'Pi listed its loaded resources and read the private skill during a turn.' : attachment ? `Pi ${groupAttachment ? 'group' : 'direct'} attachment transport and SendFile passed.` : meeting ? 'Pi read the meeting transcript and resumed.' : speech ? `Pi ${groupSpeech ? 'group' : 'direct'} spoken reply and receipt passed.` : vaultFill ? 'Pi vault fill uses a status-only response.' : vault ? 'Pi vault request and receipt-only continuation passed.' : `Pi ${groupForm ? 'group' : 'direct'} form request, validation, and continuation passed.`)
} finally {
  worker.kill('SIGTERM')
  await Promise.race([exited, delay(2000)])
  model.close()
  await rm(root, { force: true, recursive: true })
}
