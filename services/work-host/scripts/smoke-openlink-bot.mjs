/**
 * Bot control-plane smoke check.
 *
 * Boots the built host with a fake execution substrate and a fake Pi worker,
 * then drives a real Bot turn through the Work-host gateway. This verifies the
 * Bot binding, runner selection, Pi event translation, transcript persistence
 * and the Bot prompt stream together, without needing a Project VM.
 */
import { spawn } from 'node:child_process'
import { rejects } from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createPortProbe } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const hostEntry = join(packageRoot, 'dist', 'host.mjs')
const gatewayToken = 'openlink-bot-smoke-token'
const substrateToken = 'openlink-bot-smoke-substrate-token'
const projectId = '2c51ca26-3cd0-4cb4-896d-2061de06098c'
const userId = '99999999-9999-4999-8999-999999999999'
const workspaceId = '88888888-8888-4888-8888-888888888888'
const botId = '11111111-1111-4111-8111-111111111111'
const assistantText = 'Hello from the Bot worker'
const proactiveText = 'The fixture has a documented rollback check, but no matching test.'
let releaseProactive
const proactiveGate = new Promise(resolve => { releaseProactive = resolve })
const firstReplyText = 'Hi! What would you like to work on?'
const genericReplyPrompt = 'Reply without a useful quick result'
const slowQuickReplyPrompt = 'Wait for the full result if the fast reply is late'
const inactiveReplyPrompt = 'Verify a queued reply while another conversation is active'
const formPrompt = 'Collect the project details in a form'
const formFields = [{ id: 'project', label: 'Project', kind: 'text', required: true }]
const vaultFillPrompt = 'Fill the authorized documentation login'
const vaultLogin = { origin: 'https://example.test', url: 'https://example.test/login', username: 'fixture-user', password: '{{SECRET_s23n8e5f}}' }
let didFillVault = false
let resolveVaultFill
const vaultFillReceived = new Promise(resolve => { resolveVaultFill = resolve })
const groupFormPrompt = 'Ask for the group project details'
const groupFormId = 'group-form-fixture'
const groupFormReply = 'I can continue with the group project.'
const groupFormAnswer = 'private group answer'
let groupFormIssued = false
let resolveGroupForm
const groupFormResponse = new Promise(resolve => { resolveGroupForm = resolve })
const attachedBytes = Buffer.from('Read this project note.').toString('base64')
const resultBytes = Buffer.from('A generated result.').toString('base64')
const voiceBytes = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex').toString('base64')
const recognizedSpeech = 'Please check the launch schedule.'
const meetingSummary = 'Action item: check the launch schedule.'
const skillInstruction = 'Verify every release note before writing the update.'
const enabledSkillPrompt = 'Use my enabled release writing skill.'
const disabledSkillPrompt = 'Check whether the release writing skill was disabled.'
const builtInSkill = { id: 'skill:authoring', name: 'authoring', description: 'Write a reusable skill.' }
const skillReceipts = []
const teachingPrompt = 'Learn the release review procedure from this demonstration.'
const teachingFirstReply = 'I’ll check the sequence and identify the reusable steps.'
const teachingInstructions = { name: 'Release review procedure', description: 'Review a release from the recorded example.', body: 'Open the release notes, verify checks, and summarize the outcome.' }
const teachingReceipts = []
const handoffPrompt = 'Open the account chooser and let me pick an account.'
const handoffId = 'computer-handoff-fixture'
const handoffInstruction = 'Choose an account in the prepared desktop window.'
const handoffResult = 'I verified the selected account and continued the task.'
let resolveHandoff
let returnedHandoff = false
const handoffWait = new Promise(resolve => { resolveHandoff = resolve })
const restartedBoxes = new Set()
const delegatedParentPrompt = 'Delegate a local workspace review.'
const delegatedTask = 'Read the project notes and report the approved plan.'
const delegatedResult = 'The workspace review verified the approved plan.'
let delegatedId
let releaseDelegated
const delegatedGate = new Promise(resolve => { releaseDelegated = resolve })
let resolveMeetingRead
const meetingRead = new Promise(resolve => { resolveMeetingRead = resolve })
const callSdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'
const speechToken = 'test-speech-token'
const spokenReplyPrompt = 'Send the schedule as a voice message.'
const spokenGroupPrompt = 'Send the group schedule as a voice message.'
const spokenReply = 'The review starts at ten.'
const synthesizedAudio = Buffer.from('49443304000000000000fffb9064', 'hex')
let speechRequests = 0
let groupSpeechStarted = false
let speechReceipts = 0
const groupInput = [
  { filename: 'group-note.txt', contentBase64: Buffer.from('Group project notes.').toString('base64') },
  { filename: 'group-voice.wav', contentBase64: voiceBytes },
]
const groupOutput = { filename: 'group-result.wav', contentBase64: voiceBytes }
let groupUploadsObserved = 0
let resolveGroupAttachment
const groupAttachmentResult = new Promise(resolve => { resolveGroupAttachment = resolve })
let resolveAttachment
const attachmentResult = new Promise(resolve => { resolveAttachment = resolve })
let resolveForm
const formResponse = new Promise(resolve => { resolveForm = resolve })
const completeFirstReplyPrompt = 'How many minutes are in an hour?'
const completeFirstReplyText = 'An hour has 60 minutes.'
const privateGroupDraft = 'This draft must never reach the public group.'
const fullTurnPrompts = []
let observationAt = 0
let proactiveManagementResolved = false
let connectorToolsResolved = false
let releaseBurst
const burstGate = new Promise(resolve => { releaseBurst = resolve })
let burstStarted = 0
const burstPrompt = 'Keep working on the queued messages'

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function freePort() {
  const probe = createPortProbe()
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address()
  await new Promise((resolve) => probe.close(resolve))
  return port
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function readJson(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? JSON.parse(text) : {}
}

function json(response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
  response.end(body)
}

async function request(baseUrl, command, body, token = gatewayToken) {
  const response = await fetch(`${baseUrl}/api/${command}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
  const payload = await response.json().catch(() => null)
  assert(response.ok, `${command} failed with HTTP ${response.status}: ${JSON.stringify(payload)}`)
  return payload
}

async function waitForHealth(baseUrl, child) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`host exited before health check (${child.exitCode ?? child.signalCode})`)
    }
    try {
      const response = await fetch(`${baseUrl}/health`, { headers: { Authorization: `Bearer ${gatewayToken}` } })
      if (response.ok) {
        const payload = await response.json()
        assert(payload?.ok === true, 'host health response did not report ok')
        return
      }
    } catch {}
    await delay(100)
  }
  throw new Error('host did not become healthy within 30 seconds')
}

const substratePort = await freePort()
const substrateUrl = `http://127.0.0.1:${substratePort}`
const substrate = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', substrateUrl)
    if (request.method === 'GET' && url.pathname === '/v1/resources' && url.searchParams.get('scope') === 'skill') {
      return json(response, 200, { skills: [{ ...builtInSkill, path: '/internal/skills/authoring.md' }] })
    }
    if (request.method === 'POST' && url.pathname === '/v1/subagents/run') {
      assert((await readJson(request)).task === delegatedTask, 'The subagent did not receive the delegated task')
      response.writeHead(200, { 'content-type': 'application/x-ndjson' })
      response.write(JSON.stringify({ type: 'step', id: 'read-notes', name: 'read_workspace_text', status: 'pending' }) + '\n')
      await delegatedGate
      response.write(JSON.stringify({ type: 'step', id: 'read-notes', name: 'read_workspace_text', status: 'done' }) + '\n')
      return response.end(JSON.stringify({ type: 'result', text: delegatedResult }) + '\n')
    }
    if (request.method === 'POST' && url.pathname === '/voice/realtime/calls') {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': request.headers['content-type'] } }).formData()
      assert(form.get('sdp') === callSdp && JSON.parse(form.get('session')).model === 'voice-fixture', 'The call offer did not reach its service')
      return response.writeHead(201, { location: '/voice/realtime/calls/rtc_fixture', 'content-type': 'application/sdp' }).end(callSdp)
    }
    if (request.method === 'POST' && url.pathname === '/voice/realtime/calls/rtc_fixture/hangup') return response.writeHead(204).end()
    if (request.method === 'POST' && url.pathname === '/speech/audio/speech') {
      assert(request.headers.authorization === 'Bearer ' + speechToken, 'Speech synthesis authorization is missing')
      const body = await readJson(request)
      assert(body.model === 'speech-fixture' && body.voice === 'fixture-voice' && body.input === spokenReply && body.response_format === 'mp3', 'Speech synthesis received the wrong payload')
      speechRequests += 1
      return response.writeHead(200, { 'content-type': 'audio/mpeg' }).end(synthesizedAudio)
    }
    if (request.method === 'POST' && url.pathname === '/speech/audio/transcriptions') {
      assert(request.headers.authorization === 'Bearer ' + speechToken, 'The transcription service did not receive its own authorization')
      const bytes = []
      for await (const chunk of request) bytes.push(chunk)
      const form = await new Response(Buffer.concat(bytes), { headers: { 'content-type': request.headers['content-type'] } }).formData()
      const file = form.get('file')
      if (file.type === 'audio/mpeg') {
        assert(Buffer.from(await file.arrayBuffer()).equals(synthesizedAudio), 'Generated speech changed while crossing group turns')
        return json(response, 200, { text: spokenReply })
      }
      assert(form.get('model') === 'speech-fixture' && file.name === 'recording.wav' && file.type === 'audio/wav', 'The transcription request did not identify the expected model and recording')
      assert(Buffer.from(await file.arrayBuffer()).toString('base64') === voiceBytes, 'The transcription request changed the recording bytes')
      return json(response, 200, { text: recognizedSpeech })
    }
    if (request.method === 'POST' && url.pathname === '/api/bots/internal/manage') {
      const body = await readJson(request)
      assert(request.headers.authorization === `Bearer ${gatewayToken}`, 'The management callback was not authenticated')
      assert(body.botId === botId && body.userId === userId && body.workspaceId === workspaceId, 'The management callback did not use the Bot binding scope')
      assert(body.action === 'create_routine' && body.schedule === '0 9 * * 1-5', 'The proactive routine request was not forwarded')
      return json(response, 201, { routine: { id: 'rollback-review', isEnabled: false } })
    }
    if (request.method === 'POST' && url.pathname === '/v1/group/management/resolve') {
      const body = await readJson(request)
      if (body.id === 'group-speech-fixture') {
        assert(JSON.stringify(body.result) === '{"status":"sent"}', 'Group speech returned more than a receipt')
        return response.writeHead(204).end()
      }
      assert(body.id === 'group-send-file-fixture' && body.result?.attached === true, 'Group member file delivery did not resolve')
      resolveGroupAttachment()
      return response.writeHead(204).end()
    }
    if (request.method === 'POST' && url.pathname === '/v1/group/extension-ui-response') {
      const body = await readJson(request)
      assert(body.id === groupFormId && JSON.parse(body.value).project === groupFormAnswer, 'The group answer did not reach the waiting worker')
      resolveGroupForm()
      return response.writeHead(204).end()
    }
    if (request.method === 'POST' && url.pathname === '/v1/management/resolve') {
      const body = await readJson(request)
      if (['teaching-save', 'teaching-save-again', 'teaching-unapproved'].includes(body.id)) {
        teachingReceipts.push(body)
        return response.writeHead(204).end()
      }
      if (body.id === 'list-skill-fixture' || body.id === 'read-skill-fixture' || body.id === 'disabled-skill-fixture') {
        skillReceipts.push(body)
        return response.writeHead(204).end()
      }
      if (body.id === 'start-delegated-fixture') {
        assert(body.result.status === 'running', 'The Bot did not receive a started subagent')
        delegatedId = body.result.taskId
        return response.writeHead(204).end()
      }
      if (body.id === 'read-meeting-fixture') {
        assert(body.result?.speech?.text === recognizedSpeech, 'The Worker did not read the saved meeting transcript')
        resolveMeetingRead()
        return response.writeHead(204).end()
      }
      if (body.id === 'speech-fixture') {
        assert(JSON.stringify(body.result) === '{"status":"sent"}', 'Direct speech returned more than a receipt')
        speechReceipts += 1
        return response.writeHead(204).end()
      }
      if (body.id === 'vault-fill-fixture') {
        assert(didFillVault && JSON.stringify(body.result) === '{"outcome":"filled"}', 'The model did not receive a status-only Chrome result')
        resolveVaultFill()
        return response.writeHead(204).end()
      }
      if (body.id === 'send-file-fixture') {
        assert(body.result?.attached === true, 'The Worker could not deliver its attachment')
        resolveAttachment()
        return response.writeHead(204).end()
      }
      if (body.id === 'connector-tools-call') {
        assert(body.result?.servers?.length === 1 && body.result.servers[0]?.name === 'Connector fixture', 'The Bot could not list its configured MCP server')
        assert(!JSON.stringify(body.result).includes('fixture-credential'), 'The Bot tool received a saved credential')
        connectorToolsResolved = true
        response.writeHead(204).end()
        return
      }
      assert(body.id === 'proactive-tool-call' && body.result?.routine?.id === 'rollback-review', 'The tool did not receive its correlated result')
      proactiveManagementResolved = true
      response.writeHead(204).end()
      return
    }
    if (request.method === 'POST' && url.pathname === `/v1/substrate/bots/bot-${botId}/fill-login`) {
      const body = await readJson(request)
      assert(request.headers.authorization === `Bearer ${substrateToken}`, 'The fill did not use the private substrate token')
      assert(body.userId === userId && body.workspaceId === workspaceId && body.projectId === projectId, 'The fill lost its Bot binding')
      assert(body.origin === vaultLogin.origin && body.url === vaultLogin.url && body.username === vaultLogin.username && body.password === vaultLogin.password, 'A different login reached the private Chrome route')
      didFillVault = true
      return json(response, 200, { outcome: 'filled' })
    }
    if (request.method === 'POST' && /^\/v1\/substrate\/bots\/[^/]+\/(?:ensure|desktop|restart)$/.test(url.pathname)) {
      const body = await readJson(request)
      assert(typeof body.projectId === 'string', 'substrate ensure did not receive a projectId')
      assert(body.runtimeConfiguration?.providerId === 'deepseek', 'substrate ensure did not receive the runtime configuration')
      const boxKey = decodeURIComponent(url.pathname.split('/')[4] ?? '')
      if (url.pathname.endsWith('/restart')) {
        assert(request.headers.authorization === `Bearer ${substrateToken}`, 'The restart did not use the private substrate token')
        assert(!restartedBoxes.has(boxKey), 'The restart was dispatched more than once')
        restartedBoxes.add(boxKey)
      }
      return json(response, 200, {
        ok: true,
        boxKey,
        sandboxId: restartedBoxes.has(boxKey) ? 'sandbox-restarted' : 'sandbox-smoke',
        workerUrl: substrateUrl,
        workerHeaders: { 'X-OpenLink-Agent-Worker-Token': 'worker-token' },
        desktopUrl: `${substrateUrl}/desktop/vnc.html`,
        vncUrl: `${substrateUrl}/desktop/vnc.html`,
      })
    }
    if (request.method === 'DELETE' && /^\/v1\/substrate\/bots\/[^/]+$/.test(url.pathname)) {
      return json(response, 200, { ok: true, released: true })
    }
    if (request.method === 'POST' && url.pathname === '/v1/inspiration/observations') {
      return json(response, 200, {
        cursor: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:${observationAt ? 1 : 0}`,
        observations: observationAt ? [{ sequence: 1, observedAt: observationAt, files: ['tests/rollback.test.ts'] }] : [],
      })
    }
    if (request.method === 'POST' && url.pathname === '/v1/inspiration/context') {
      return json(response, 200, { topLevel: ['tests'], recentFiles: ['tests/rollback.test.ts'] })
    }
    if (request.method === 'POST' && url.pathname === '/v1/inspiration/complete') {
      const { systemPrompt, prompt, maxTokens, temperature, latencySensitive } = await readJson(request)
      if (systemPrompt.startsWith('Write the first conversational sentence')) {
        const dialogue = JSON.parse(prompt)
        assert(temperature === 0.85 && maxTokens === 192, 'The first-response completion did not use its own sampling options')
        assert(systemPrompt.includes('in the user’s language') && latencySensitive, 'The first-reply request did not select the latency-sensitive path')
        const finished = dialogue.latestUserMessage === completeFirstReplyPrompt
        if (dialogue.latestUserMessage === teachingPrompt) {
          assert(dialogue.hasAttachments === true, 'The first reply did not know a demonstration was attached')
          return json(response, 200, { text: JSON.stringify({ m: teachingFirstReply, f: false, e: null }) })
        }
        if (dialogue.latestUserMessage === inactiveReplyPrompt || dialogue.latestUserMessage === formPrompt || dialogue.latestUserMessage === vaultFillPrompt) return json(response, 200, { text: '' })
        if (dialogue.latestUserMessage === burstPrompt) {
          await delay(200)
          return json(response, 200, { text: JSON.stringify({ m: 'I’ll check each queued request', f: true, e: null }) })
        }
        if (dialogue.latestUserMessage === slowQuickReplyPrompt) {
          await delay(4_500)
          return json(response, 200, { text: JSON.stringify({ m: 'This arrived too late.', f: true, e: null }) })
        }
        const firstReply = { message: finished ? completeFirstReplyText : firstReplyText, emoji: finished ? null : '👋', needsFollowUp: !finished }
        return json(response, 200, { text: dialogue.latestUserMessage === genericReplyPrompt ? '收到你的消息。' : JSON.stringify(firstReply) })
      }
      const result = systemPrompt.startsWith('You score') ? { score: 0.98, reason: 'New release check' }
        : systemPrompt.includes('candidate gate') ? { selection: 0, mode: 'investigate', reason: 'Read-only verification is useful' }
        : { candidates: [{ title: 'Inspect rollback validation', whyNow: 'The test file changed', firstAction: 'Read the test file', expectedValue: 0.9, lens: 'tests' }] }
      return json(response, 200, { text: JSON.stringify(result), costUsd: 0, usage: { totalTokens: 20 } })
    }
    if (request.method === 'POST' && url.pathname === '/v1/group/events') {
      const body = await readJson(request)
      assert(body.deliveryGuidance?.includes('participant in a group chat'), 'The isolated worker did not receive the group system prompt')
      response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
      if (!groupSpeechStarted && body.message.includes(spokenGroupPrompt)) {
        groupSpeechStarted = true
        assert(body.speechTool === true, 'Group Pi request did not advertise speech synthesis')
        response.write(JSON.stringify({ type: 'openlink_bot_management', id: 'group-speech-fixture', parameters: { kind: 'speech', message: spokenReply } }) + '\n')
      }
      if (body.message.includes(groupFormPrompt) && !groupFormIssued) {
        groupFormIssued = true
        assert(body.groupQuestions === true, 'The group member was not allowed to ask')
        response.write(JSON.stringify({ type: 'extension_ui_request', id: groupFormId, groupQuestion: true, method: 'form', title: 'Project details', fields: formFields }) + '\n')
        await groupFormResponse
        response.write(JSON.stringify({ type: 'openlink_confirmation_resolved', id: groupFormId }) + '\n')
        response.write(JSON.stringify({ type: 'send-message', message: { content: groupFormReply } }) + '\n')
      }
      if (body.message.includes(groupInput[0].filename)) {
        assert(body.groupFiles === true, 'The group did not grant file delivery to its member')
        for (const input of groupInput) {
          assert(body.message.includes(input.filename), 'One file from the batch is missing from the group history')
          const received = body.attachments?.find(file => file.filename === input.filename)
          assert(received?.contentBase64 === input.contentBase64, 'An attachment from the same batch did not reach the group member')
          if (input.filename.endsWith('.wav')) assert(received.mediaType === 'audio/wav', 'The group worker lost the audio type')
        }
        assert(!body.attachments.some(file => file.filename === 'note.txt' || file.filename === 'result.txt'), 'A private file crossed into the group')
        const transcript = body.attachments.find(file => file.type === 'text')
        assert(transcript?.text.includes(recognizedSpeech) && transcript.text.includes('"filename":"group-voice.wav"'), 'The same Pi turn did not receive the voice transcript')
        assert(!JSON.stringify(body).includes(speechToken), 'The speech credential reached the Bot worker')
        groupUploadsObserved += 1
        if (groupUploadsObserved === 1) {
          response.write(JSON.stringify({ type: 'openlink_bot_management', id: 'group-send-file-fixture', parameters: { kind: 'attachment', ...groupOutput } }) + '\n')
          await groupAttachmentResult
        }
      }
      for (const event of [
        { type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: privateGroupDraft } },
        { type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: privateGroupDraft } },
        { type: 'send-message', message: { content: '{"message":null}' } },
        { type: 'send-message', message: { content: assistantText } },
        { type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: privateGroupDraft }] } },
        { type: 'agent_settled' },
      ]) response.write(`${JSON.stringify(event)}\n`)
      response.end()
      return
    }
    if (request.method === 'POST' && url.pathname === '/v1/events') {
      const body = await readJson(request)
      assert(typeof body.message === 'string' && (body.message.length > 0 || body.attachments?.length), 'Pi worker received an empty prompt')
      fullTurnPrompts.push(body.message)
      response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
      if (body.message === handoffPrompt) {
        response.write(JSON.stringify({ type: 'extension_ui_request', id: handoffId, method: 'computer-handoff', title: 'Computer handoff', message: handoffInstruction }) + '\n')
        await handoffWait
        response.write(JSON.stringify({ type: 'openlink_confirmation_resolved', id: handoffId }) + '\n')
        response.write(JSON.stringify({ type: 'send-message', message: { content: handoffResult } }) + '\n')
        return response.end(JSON.stringify({ type: 'agent_settled' }) + '\n')
      }
      if (body.message === teachingPrompt || body.message === teachingPrompt + ' Unapproved tool.') {
        const teaching = body.message === teachingPrompt
        assert((body.teachWorkflow === true) === teaching, 'The Worker received the wrong teaching authorization')
        if (teaching) {
          assert(body.attachments?.[0]?.url.startsWith('data:image/jpeg;base64,'), 'The teaching frames did not reach the Worker')
          assert(body.deliveryGuidance?.includes(teachingFirstReply), 'The learning turn did not continue after the first reply')
        }
        for (const id of teaching ? ['teaching-save', 'teaching-save-again'] : ['teaching-unapproved']) {
          response.write(JSON.stringify({ type: 'openlink_bot_management', id, parameters: { kind: 'teach-workflow', ...teachingInstructions } }) + '\n')
        }
        return response.end(JSON.stringify({ type: 'agent_settled' }) + '\n')
      }
      if (body.message === enabledSkillPrompt || body.message === disabledSkillPrompt) {
        const enabled = body.message === enabledSkillPrompt
        assert((body.skillTools === true) === enabled, 'The Worker advertised the private skill tool in the wrong state')
        assert(Boolean(body.skillHints?.includes('release-writing')) === enabled && !body.skillHints?.includes(skillInstruction), 'Skill hints did not reflect the enabled catalog')
        if (enabled) response.write(JSON.stringify({ type: 'openlink_bot_management', id: 'list-skill-fixture', parameters: {
          kind: 'bot-skill', action: 'list',
        } }) + '\n')
        response.write(JSON.stringify({ type: 'openlink_bot_management', id: enabled ? 'read-skill-fixture' : 'disabled-skill-fixture', parameters: {
          kind: 'bot-skill', action: 'read', id: 'release-writing',
        } }) + '\n')
        return response.end(JSON.stringify({ type: 'agent_settled' }) + '\n')
      }
      if (body.message.includes('The user invoked the "Release checklist" workflow')) {
        assert(body.message.includes('Check the release notes and reply with a release summary.'), 'The saved workflow recipe did not reach the worker')
        response.write(JSON.stringify({ type: 'send-message', message: { content: 'The workflow checked the release notes.' } }) + '\n')
        return response.end(JSON.stringify({ type: 'agent_settled' }) + '\n')
      }
      if (body.message === delegatedParentPrompt) {
        response.write(JSON.stringify({ type: 'openlink_bot_management', id: 'start-delegated-fixture', parameters: {
          kind: 'subagent', action: 'start', title: 'Review the workspace', task: delegatedTask,
        } }) + '\n')
        return response.end(JSON.stringify({ type: 'agent_settled' }) + '\n')
      }
      if (body.message.startsWith('Summarize the saved meeting ')) {
        const meetingId = body.message.split(' ')[4].replace(/\.$/, '')
        response.write(JSON.stringify({ type: 'openlink_bot_management', id: 'read-meeting-fixture', parameters: { kind: 'meeting-read', meetingId, index: 0 } }) + '\n')
        await meetingRead
        response.write(JSON.stringify({ type: 'send-message', message: { content: meetingSummary } }) + '\n')
        return response.end(JSON.stringify({ type: 'agent_settled' }) + '\n')
      }
      if (body.message === spokenReplyPrompt) {
        assert(body.speechTool === true && !JSON.stringify(body).includes(speechToken), 'Direct Pi request did not advertise speech synthesis safely')
        const event = JSON.stringify({ type: 'openlink_bot_management', id: 'speech-fixture', parameters: { kind: 'speech', message: spokenReply } }) + '\n'
        response.write(event)
        response.write(event)
        return response.end(JSON.stringify({ type: 'agent_settled' }) + '\n')
      }
      if (body.attachments?.length) {
        const note = body.attachments.find(file => file.filename === 'note.txt')
        assert(note?.contentBase64 === attachedBytes, 'The uploaded file did not reach the Worker')
        assert(body.attachments.find(file => file.type === 'text')?.text.includes(recognizedSpeech), 'The direct turn did not receive the voice transcript')
        assert(body.attachments.find(file => file.filename === 'private-voice.wav')?.contentBase64 === voiceBytes, 'The original direct recording did not reach the Worker')
        response.write(JSON.stringify({ type: 'openlink_bot_management', id: 'send-file-fixture', parameters: { kind: 'attachment', filename: 'result.txt', contentBase64: resultBytes } }) + '\n')
        await attachmentResult
      }
      if (body.message === formPrompt) {
        response.write(JSON.stringify({ type: 'extension_ui_request', id: 'form-fixture', method: 'form', title: 'Project details', fields: formFields }) + '\n')
        await formResponse
        response.write(JSON.stringify({ type: 'openlink_confirmation_resolved', id: 'form-fixture' }) + '\n')
      }
      if (body.message === vaultFillPrompt) {
        response.write(JSON.stringify({ type: 'openlink_bot_management', id: 'vault-fill-fixture', parameters: { kind: 'vault-fill', url: vaultLogin.url } }) + '\n')
        await vaultFillReceived
      }
      if (body.message.includes(burstPrompt)) {
        burstStarted += 1
        await burstGate
      }
      if (body.message.startsWith('This is the first Bot in the workspace.')) {
        response.write(`${JSON.stringify({ type: 'send-message', message: { content: 'Want me to set up a specialist teammate or start a group?' } })}\n`)
      }
      if (body.message === 'hello Bot') {
        assert(body.deliveryGuidance?.includes('SendMessage'), 'Work-host did not supply Bot delivery guidance')
        assert(body.deliveryGuidance?.includes(firstReplyText), 'The continuation did not receive the delivered first reply')
        await delay(5_100)
        response.write(`${JSON.stringify({ type: 'send-message', message: { content: firstReplyText } })}\n`)
        response.write(`${JSON.stringify({ type: 'send-message', message: { content: 'I verified the first checkpoint.' } })}\n`)
      }
      if (body.message === genericReplyPrompt) await delay(150)
      if (body.message === inactiveReplyPrompt) await delay(250)
      if (body.message.startsWith('[GitHub event]')) {
        assert(body.connectorTools === true, 'The event turn cannot use configured connectors')
        response.write(`${JSON.stringify({ type: 'openlink_bot_management', id: 'connector-tools-call', parameters: { kind: 'mcp', action: 'list' } })}\n`)
      }
      if (body.message.startsWith('[inspiration]')) {
        assert(body.management === true, 'Proactive turns do not have the management tool')
        await proactiveGate
        response.write(`${JSON.stringify({ type: 'openlink_bot_management', id: 'proactive-tool-call', parameters: {
          action: 'create_routine', name: 'Rollback review', schedule: '0 9 * * 1-5', prompt: 'Review the current rollback checks.', isEnabled: false,
        } })}\n`)
      }
      const finalText = body.message.startsWith('[inspiration]') ? JSON.stringify({ message: proactiveText })
        : body.message === 'hello Bot' ? JSON.stringify({ message: assistantText }) : assistantText
      response.write(`${JSON.stringify({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: finalText } })}\n`)
      response.write(`${JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: finalText }], usage: { input: 2, output: 5 } } })}\n`)
      response.write(`${JSON.stringify({ type: 'agent_settled' })}\n`)
      response.end()
      return
    }
    if (request.method === 'POST' && url.pathname === '/v1/extension-ui-response') {
      const body = await readJson(request)
      if (body.id === handoffId) {
        if (returnedHandoff) return json(response, 410, { error: 'The computer handoff is no longer active' })
        assert(body.computerHandoff === true && body.confirmed === true && body.value === undefined, 'The handoff answer did not reach its waiting Worker')
        returnedHandoff = true
        resolveHandoff()
        return response.writeHead(204).end()
      }
      if (body.id === 'form-fixture') {
        assert(JSON.parse(body.value).project === 'Launch plan', 'The answer did not reach the waiting Worker')
        resolveForm()
      }
      return json(response, 202, { ok: true })
    }
    if (request.method === 'POST' && url.pathname === '/v1/cancel') {
      return json(response, 202, { ok: true })
    }
    return json(response, 404, { error: `unexpected substrate route ${request.method} ${url.pathname}` })
  })().catch((error) => {
    if (!response.headersSent) json(response, 500, { error: error instanceof Error ? error.message : String(error) })
    else {
      console.error(error)
      response.end()
    }
  })
})
await new Promise((resolve) => substrate.listen(substratePort, '127.0.0.1', resolve))

const port = await freePort()
const baseUrl = `http://127.0.0.1:${port}`
const dataRoot = mkdtempSync(join(tmpdir(), 'openlink-work-host-bot-'))
const child = spawn(process.execPath, [hostEntry], {
  cwd: packageRoot,
  env: {
    ...process.env,
    SLATE_DATA_ROOT: dataRoot,
    SLATE_HOST_PORT: String(port),
    SLATE_GATEWAY_TOKEN: gatewayToken,
    SLATE_GATEWAY_REQUIRE_AUTH: '1',
    SLATE_USE_EXISTING_BOX_EXEC_DAEMON: '1',
    SLATE_BACKEND_URL: 'http://127.0.0.1:1',
    OPENLINK_AGENT_HOST_URL: substrateUrl,
    OPENLINK_WORK_HOST_APP_ORIGIN: substrateUrl,
    OPENLINK_WORK_HOST_TRANSCRIPTION_BASE_URL: substrateUrl + '/speech',
    OPENLINK_WORK_HOST_TRANSCRIPTION_MODEL: 'speech-fixture',
    OPENLINK_WORK_HOST_TRANSCRIPTION_API_KEY: speechToken,
    OPENLINK_WORK_HOST_SPEECH_BASE_URL: substrateUrl + '/speech',
    OPENLINK_WORK_HOST_SPEECH_MODEL: 'speech-fixture',
    OPENLINK_WORK_HOST_SPEECH_VOICE: 'fixture-voice',
    OPENLINK_WORK_HOST_SPEECH_API_KEY: speechToken,
    OPENLINK_WORK_HOST_REALTIME_BASE_URL: substrateUrl + '/voice',
    OPENLINK_WORK_HOST_REALTIME_MODEL: 'voice-fixture',
    OPENLINK_WORK_HOST_REALTIME_API_KEY: speechToken,
    OPENLINK_SUBSTRATE_API_TOKEN: substrateToken,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let output = ''
let errors = ''
child.stdout.on('data', (chunk) => { output += String(chunk) })
child.stderr.on('data', (chunk) => { errors += String(chunk) })

try {
  await waitForHealth(baseUrl, child)
  const created = await request(baseUrl, 'createBackgroundAgent', {
    name: 'Bot Smoke Agent',
    description: 'Bot control-plane verification',
    avatarShape: 'blob',
    avatarColor: 'orange',
    origin: 'user',
    isIntroductionSuppressed: false,
  })
  const agentId = created?.agent?.id
  assert(typeof agentId === 'string' && agentId.length > 0, 'createBackgroundAgent did not return an agent id')

  const voiceCall = { agentId, userId, callId: randomUUID() }
  const connectedCall = await request(baseUrl, 'botVoiceCall', { ...voiceCall, action: 'start', offer: callSdp })
  assert(connectedCall.status === 'accepted' && connectedCall.answer === callSdp, 'Work Host did not return the call answer')
  assert((await request(baseUrl, 'botVoiceCall', { ...voiceCall, action: 'connected' })).status === 'connected', 'Work Host did not mark the call connected')
  await request(baseUrl, 'botVoiceCall', { ...voiceCall, action: 'end' })
  const callHistory = await request(baseUrl, 'getAgentTranscriptTail', { id: agentId, limit: 5 })
  assert(callHistory.entries.some(entry => entry.id === 'voice-call-' + voiceCall.callId && entry.event.reason === 'hangup'), 'The completed voice call did not persist')

  const box = await request(baseUrl, 'ensureBotBox', {
    agentId,
    botId,
    projectId,
    userId,
    workspaceId,
    runtimeConfiguration: {
      providerId: 'deepseek',
      modelId: 'deepseek-v4-flash',
      apiKey: 'smoke-key',
      baseUrl: 'https://api.deepseek.com',
      revision: 'smoke-revision',
    },
  })
  assert(box?.boxKey === `bot-${botId}`, 'ensureBotBox returned a different box key')
  assert(box?.desktopUrl === `${substrateUrl}/desktop/vnc.html`, 'ensureBotBox returned a different desktop URL')

  const introduction = await request(baseUrl, 'kickstartAgent', { id: agentId })
  assert(introduction.isIntroductionInFlight, 'A newly provisioned Bot did not start its welcome')
  const welcomeDeadline = Date.now() + 10_000
  let welcomed = false
  while (Date.now() < welcomeDeadline) {
    const entries = await request(baseUrl, 'getAgentTranscript', { id: agentId })
    if (entries.some(entry => entry.kind === 'send-message' && entry.message?.content === 'Want me to set up a specialist teammate or start a group?')) {
      welcomed = true
      break
    }
    await delay(100)
  }
  assert(welcomed, 'The welcome model response was not persisted')
  const nextIntroduction = await request(baseUrl, 'kickstartAgent', { id: agentId })
  assert(!nextIntroduction.isIntroductionInFlight, 'A completed welcome ran again')

  const stream = await fetch(`${baseUrl}/api/bot/sendPrompt`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gatewayToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, prompt: 'hello Bot' }),
    signal: AbortSignal.timeout(30_000),
  })
  const streamText = await stream.text()
  assert(stream.ok, `Bot prompt stream failed with HTTP ${stream.status}: ${streamText.slice(0, 2000)}`)
  const frames = streamText.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const transcript = frames.filter(frame => frame.channel === 'transcript').map(frame => frame.payload?.entry).filter(Boolean)
  const accepted = transcript.find(entry => entry.kind === 'message' && entry.role === 'user' && entry.content === 'hello Bot')
  const receipt = transcript.find(entry => entry.hostReceipt === true)
  assert(accepted && receipt, 'Work-host did not publish a receipt during the slow Worker turn')
  assert(receipt.message?.content === firstReplyText, 'The first reply did not come from the model completion')
  assert(receipt.timestampMs - accepted.timestampMs <= 4_000, 'The receipt missed the four-second deadline')
  assert(transcript.some(entry => entry.id === accepted.id && entry.reactions?.some(({ emoji, by }) => emoji === '👋' && by === agentId)), 'The first reply reaction did not attach to the user’s message')
  assert(transcript.filter(entry => entry.message?.content === firstReplyText).length === 1, 'The continuation duplicated the first reply')
  const partialIndex = transcript.findIndex(entry => entry.message?.content === 'I verified the first checkpoint.')
  const finalIndex = transcript.findIndex(entry => entry.message?.content === assistantText)
  assert(partialIndex > transcript.indexOf(receipt) && finalIndex > partialIndex, 'Receipt, progress and final text must be delivered in order')
  assert(
    frames.some((frame) => frame.channel === 'transcript'
      && frame.payload?.entry?.kind === 'send-message'
      && frame.payload.entry.message?.content === assistantText),
    'the Bot stream did not deliver the assistant message',
  )
  assert(
    frames.some((frame) => frame.channel === 'bot-turn' && frame.payload?.phase === 'ended' && frame.payload?.ok === true),
    'the Bot stream did not end the turn',
  )

  const genericStream = await fetch(`${baseUrl}/api/bot/sendPrompt`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gatewayToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, prompt: genericReplyPrompt }),
    signal: AbortSignal.timeout(30_000),
  })
  const genericFrames = (await genericStream.text()).split('\n').filter(Boolean).map(line => JSON.parse(line))
  const genericEntries = genericFrames.filter(frame => frame.channel === 'transcript').map(frame => frame.payload?.entry).filter(Boolean)
  assert(genericStream.ok && genericEntries.some(entry => entry.message?.content === assistantText), 'The full turn did not answer after an invalid quick reply')
  assert(!genericEntries.some(entry => entry.hostReceipt === true || entry.message?.content === '收到你的消息。'), 'Generic text escaped into the transcript')

  const completeStream = await fetch(`${baseUrl}/api/bot/sendPrompt`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gatewayToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, prompt: completeFirstReplyPrompt }),
    signal: AbortSignal.timeout(30_000),
  })
  const completeFrames = (await completeStream.text()).split('\n').filter(Boolean).map(line => JSON.parse(line))
  const completeMessages = completeFrames.filter(frame => frame.channel === 'transcript' && frame.payload?.entry?.kind === 'send-message')
  assert(completeStream.ok && completeMessages.length === 1 && completeMessages[0].payload.entry.message.content === completeFirstReplyText, 'A complete first reply did not finish the turn on its own')
  assert(!fullTurnPrompts.includes(completeFirstReplyPrompt), 'The model declined a follow-up, but the host ran one')
  assert(!completeFrames.some(frame => frame.channel === 'tray' && frame.payload?.tray?.kind === 'error'), 'The host reported a failure for a completed first reply')

  const slowQuickStream = await fetch(`${baseUrl}/api/bot/sendPrompt`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gatewayToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, prompt: slowQuickReplyPrompt }),
    signal: AbortSignal.timeout(30_000),
  })
  const slowQuickEntries = (await slowQuickStream.text()).split('\n').filter(Boolean)
    .map(line => JSON.parse(line).payload?.entry).filter(Boolean)
  assert(!slowQuickEntries.some(entry => entry.hostReceipt), 'A first reply arrived after its deadline')
  assert(slowQuickEntries.some(entry => entry.message?.content === assistantText), 'The full reply did not continue after the deadline')

  try {
    const send = (clientNonce, replyToId) => request(baseUrl, 'sendPrompt', {
      agentId, prompt: burstPrompt, acceptOnly: true, requireQuickBotReply: true, clientNonce, replyToId,
    });
    const first = await send('burst-first-send');
    const startedBy = Date.now() + 5_000;
    while (burstStarted === 0 && Date.now() < startedBy) await delay(30);
    assert(burstStarted === 1, 'The first queued turn did not reach the held worker');
    const second = await send('burst-second-send', first.entryId);
    const third = await send('burst-third-send');
    assert(new Set([first.entryId, second.entryId, third.entryId]).size === 3, 'Identical sends did not get separate durable IDs');
    const replay = await send('burst-second-send', first.entryId);
    assert(replay.entryId === second.entryId && burstStarted === 1, 'Acceptance waited for a reply or replay started another turn');
    const stored = await request(baseUrl, 'getAgentTranscript', { id: agentId });
    const acceptedEntries = stored.filter(entry => entry.content === burstPrompt);
    assert(acceptedEntries.map(entry => entry.id).join(',') === [first.entryId, second.entryId, third.entryId].join(','), 'Queued messages were missing or out of order');
    assert(acceptedEntries[1].replyTo === first.entryId, 'The queued reply did not keep its target');
    const quickDeadline = Date.now() + 3_500;
    let quickReplies;
    while (Date.now() < quickDeadline) {
      const entries = await request(baseUrl, 'getAgentTranscript', { id: agentId });
      quickReplies = entries.filter(entry => entry.hostReceipt && acceptedEntries.some(sent => sent.id === entry.firstBotReplyTo));
      if (quickReplies.length === 3) break;
      await delay(50);
    }
    assert(quickReplies?.length === 3, 'A new send cancelled another message’s first reply');
    assert(quickReplies.every(reply => reply.timestampMs - acceptedEntries.find(sent => sent.id === reply.firstBotReplyTo).timestampMs <= 4_000), 'A queued first reply missed its budget');
  } finally {
    releaseBurst();
  }
  const burstDeadline = Date.now() + 8_000;
  while (burstStarted < 3 && Date.now() < burstDeadline) await delay(30);
  assert(burstStarted === 3, 'One or more accepted user messages never reached the model');

  await request(baseUrl, 'sendPrompt', {
    agentId, prompt: formPrompt, clientNonce: 'bot-form-smoke-request', acceptOnly: true, requireQuickBotReply: true,
  })
  const formDeadline = Date.now() + 8_000
  let proposedForm
  while (!proposedForm && Date.now() < formDeadline) {
    const entries = await request(baseUrl, 'getAgentTranscript', { id: agentId })
    proposedForm = entries.find(entry => entry.message?.widget?.id === 'form-fixture')
    if (!proposedForm) await delay(50)
  }
  assert(JSON.stringify(proposedForm?.message?.widget?.fields) === JSON.stringify(formFields), 'The form did not persist with its field schema')
  await request(baseUrl, 'respondBotExtensionUi', { agentId, id: 'form-fixture', value: JSON.stringify({ project: 'Launch plan' }) })
  const resolutionDeadline = Date.now() + 8_000
  let resolution
  while (!resolution && Date.now() < resolutionDeadline) {
    const entries = await request(baseUrl, 'getAgentTranscript', { id: agentId })
    resolution = entries.find(entry => entry.event?.extensionUiId === 'form-fixture')
    if (!resolution) await delay(50)
  }
  assert(resolution?.event?.type === 'confirmation-resolved' && !JSON.stringify(resolution).includes('Launch plan'), 'The form did not resolve safely in history')

  const { logins } = await request(baseUrl, 'configureAccountVault', { action: 'save', userId, name: 'Documentation', ...vaultLogin })
  const { id: loginId, origin, updatedAt } = logins[0]
  await request(baseUrl, 'configureAccountVault', { action: 'grant', userId, id: loginId, botId, workspaceId, origin, updatedAt })
  await request(baseUrl, 'sendPrompt', { agentId, prompt: vaultFillPrompt, clientNonce: 'vault-fill-smoke-request', acceptOnly: true })
  await Promise.race([vaultFillReceived, delay(8_000).then(() => { throw new Error('The Bot Chrome fill did not resolve') })])

  const attached = await request(baseUrl, 'sendPrompt', {
    agentId, prompt: '', clientNonce: 'bot-attachment-only-fixture', acceptOnly: true,
    attachmentUploads: [
      { filename: 'private-voice.wav', contentBase64: voiceBytes },
      { filename: 'note.txt', contentBase64: attachedBytes },
    ],
  })
  assert(attached?.accepted && typeof attached.entryId === 'string', 'An attachment-only message did not get a receipt')
  const uploaded = await request(baseUrl, 'readBotAttachment', { agentId, entryId: attached.entryId })
  assert(uploaded?.filename === 'note.txt' && uploaded.contentBase64 === attachedBytes, 'The original attachment was not downloadable')
  const fileDeadline = Date.now() + 8_000
  let generatedFile
  while (!generatedFile && Date.now() < fileDeadline) {
    const entries = await request(baseUrl, 'getAgentTranscript', { id: agentId })
    generatedFile = entries.find(entry => entry.message?.file_name === 'result.txt')
    if (!generatedFile) await delay(50)
  }
  assert(generatedFile, 'The generated attachment did not reach the conversation')
  const downloaded = await request(baseUrl, 'readBotAttachment', { agentId, entryId: generatedFile.id })
  assert(downloaded?.filename === 'result.txt' && downloaded.contentBase64 === resultBytes, 'The generated attachment was not downloadable')

  const secret = randomBytes(32).toString('hex')
  const mcp = await request(baseUrl, 'configureBotConnectors', {
    agentId, botId, action: 'save-mcp', name: 'Connector fixture', url: 'https://mcp.example.com/',
    credentialHeader: 'Authorization', credential: 'Bearer fixture-credential',
  })
  assert(mcp.settings?.mcp?.[0]?.hasCredential === true && !JSON.stringify(mcp).includes('fixture-credential'), 'The MCP credential was missing or returned')
  await request(baseUrl, 'configureBotConnectors', {
    agentId, botId, action: 'save-channel', provider: 'github', eventType: 'issues',
    scope: 'example/project', instruction: 'Summarize the issue.', secret,
  })
  const rawEvent = JSON.stringify({ repository: { full_name: 'example/project' }, action: 'opened', issue: { number: 1, title: 'Connector receipt fixture' } })
  const event = {
    agentId, botId, provider: 'github', body: Buffer.from(rawEvent).toString('base64'),
    headers: { event: 'issues', signature: `sha256=${createHmac('sha256', secret).update(rawEvent).digest('hex')}` },
  }
  const forged = await request(baseUrl, 'receiveBotConnectorEvent', { ...event, headers: { ...event.headers, signature: 'invalid' } })
  assert(forged.outcome === 'unauthorized', 'An invalid event signature was accepted')
  assert((await request(baseUrl, 'receiveBotConnectorEvent', event)).outcome === 'accepted', 'A signed event was not accepted')
  assert((await request(baseUrl, 'receiveBotConnectorEvent', event)).outcome === 'accepted', 'A retried signed delivery did not recover its receipt')
  const connectorDeadline = Date.now() + 8_000
  while (!connectorToolsResolved && Date.now() < connectorDeadline) await delay(50)
  assert(connectorToolsResolved, 'The signed event did not reach the Bot worker')
  const connectorEntries = await request(baseUrl, 'getAgentTranscript', { id: agentId })
  assert(connectorEntries.filter(entry => entry.channel === 'github').length === 1, 'The retried event duplicated its transcript entry')

  // A group has no sandbox of its own: each member runs in its own Bot box.
  const second = await request(baseUrl, 'createBackgroundAgent', {
    name: 'Bot Smoke Agent Two',
    description: 'Second group member',
    avatarShape: 'blob',
    avatarColor: 'blue',
    origin: 'user',
    isIntroductionSuppressed: true,
  })
  const secondAgentId = second?.agent?.id
  assert(typeof secondAgentId === 'string' && secondAgentId.length > 0, 'the second group member was not created')
  await request(baseUrl, 'ensureBotBox', {
    agentId: secondAgentId,
    botId: '22222222-2222-4222-8222-222222222222',
    projectId,
    userId,
    workspaceId,
    runtimeConfiguration: {
      providerId: 'deepseek',
      modelId: 'deepseek-v4-flash',
      apiKey: 'smoke-key',
      baseUrl: 'https://api.deepseek.com',
      revision: 'smoke-revision',
    },
  })
  await request(baseUrl, 'openAgent', { id: agentId })
  const skills = (target, input) => request(baseUrl, 'configureBotWorkflows', { agentId: target, input, library: 'skills' })
  const runtimeSkills = await request(baseUrl, 'getBotRuntimeSkills', { agentId: secondAgentId })
  assert(runtimeSkills.status === 'ok' && JSON.stringify(runtimeSkills.skills) === JSON.stringify([builtInSkill]), 'The runtime catalog omitted a skill or exposed private Worker metadata')
  const importedSkill = await skills(secondAgentId, { action: 'import-text', markdown: '---\nname: Release writing\ndescription: Draft team release updates.\n---\n' + skillInstruction })
  assert(importedSkill.status === 'ok' && importedSkill.workflows[0]?.id === 'release-writing', 'The skill was not imported')
  assert((await skills(agentId, { action: 'list' })).workflows.length === 0, 'A private skill leaked into another Bot library')
  for (const [prompt, expectedCount] of [[enabledSkillPrompt, 2], [disabledSkillPrompt, 3]]) {
    await request(baseUrl, 'sendPrompt', { agentId: secondAgentId, prompt, clientNonce: randomUUID(), acceptOnly: true })
    const skillDeadline = Date.now() + 8_000
    while (skillReceipts.length < expectedCount && Date.now() < skillDeadline) await delay(50)
    assert(skillReceipts.length === expectedCount, 'The Worker did not get a skill tool result')
    await skills(secondAgentId, { action: 'enable', id: 'release-writing', enabled: false })
  }
  const [listed, read, unavailable] = skillReceipts
  assert(listed.result.skills[0]?.id === 'release-writing' && !Object.hasOwn(listed.result.skills[0], 'body'), 'The skill tool list did not return metadata only')
  assert(read.result.instructions === skillInstruction && unavailable.result.status === 'not-found', 'The Worker read disabled skill instructions or lost enabled instructions')
  await skills(secondAgentId, { action: 'delete', id: 'release-writing' })

  const workspaceSkill = (target, input, space = workspaceId) => request(baseUrl, 'configureWorkspaceSkills', {
    agentId: target, userId, workspaceId: space, botName: 'Bot Smoke Agent', input,
  })
  const shareable = await skills(agentId, { action: 'create', name: 'Release brief', description: 'Write a release brief.', body: skillInstruction })
  const shareableId = shareable.workflows[0].id
  const posted = await workspaceSkill(agentId, { action: 'publish', id: shareableId })
  assert(posted.status === 'ok' && posted.skills.length === 1 && !Object.hasOwn(posted.skills[0], 'body'), 'The workspace skill could not be published or the catalog leaked its body')
  const { id: publishedId, version } = posted.skills[0]
  assert((await workspaceSkill(secondAgentId, { action: 'list' }, randomUUID())).status === 'forbidden', 'The gateway accepted a conflicting workspace binding')
  const reviewedSkill = await workspaceSkill(secondAgentId, { action: 'preview', id: publishedId })
  assert(reviewedSkill.instructions === skillInstruction && reviewedSkill.skills[0]?.localVersion === null, 'The receiving Bot could not preview the published instructions')
  const copied = await workspaceSkill(secondAgentId, { action: 'install', id: publishedId, version })
  assert(copied.skills[0]?.localVersion === version && copied.privateSkills[0]?.body === skillInstruction, 'The workspace skill could not be installed into the receiving Bot')
  assert((await workspaceSkill(agentId, { action: 'withdraw', id: publishedId })).skills.length === 0, 'The workspace skill could not be withdrawn')
  await skills(agentId, { action: 'delete', id: shareableId })
  await skills(secondAgentId, { action: 'delete', id: copied.privateSkills[0].id })

  const workflows = (target, input) => request(baseUrl, 'configureBotWorkflows', { agentId: target, input })
  await request(baseUrl, 'sendPrompt', { agentId: secondAgentId, prompt: handoffPrompt, clientNonce: randomUUID(), acceptOnly: true })
  const handoffDeadline = Date.now() + 8_000
  let handoffEntry
  while (!handoffEntry && Date.now() < handoffDeadline) {
    const entries = await request(baseUrl, 'getAgentTranscript', { id: secondAgentId })
    handoffEntry = entries.find(entry => entry.message?.widget?.id === handoffId)
    assert(!entries.some(entry => entry.message?.content === handoffResult), 'The Bot continued before the user returned control')
    if (!handoffEntry) await delay(50)
  }
  assert(handoffEntry?.message?.widget?.method === 'computer-handoff' && handoffEntry.message.widget.prompt === handoffInstruction, 'The handoff card was not written to the target transcript')
  const restartInput = { agentId: secondAgentId, botId: '22222222-2222-4222-8222-222222222222', projectId, userId, workspaceId,
    runtimeConfiguration: { providerId: 'deepseek', modelId: 'deepseek-v4-flash', apiKey: 'fixture', baseUrl: 'https://api.deepseek.com', revision: 'smoke-revision' } }
  const restart = () => fetch(baseUrl + '/api/restartBotBox', {
    method: 'POST', headers: { Authorization: `Bearer ${gatewayToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(restartInput),
  })
  const busyRestart = await restart()
  assert(busyRestart.status === 409 && restartedBoxes.size === 0, 'Restart interrupted a waiting Bot turn')
  const handoffReceipt = await request(baseUrl, 'respondBotExtensionUi', { agentId: secondAgentId, id: handoffId, computerHandoff: true, confirmed: true })
  assert(handoffReceipt.ok === true, 'The handoff could not be completed')
  let continuedHandoff = false
  while (!continuedHandoff && Date.now() < handoffDeadline) {
    const entries = await request(baseUrl, 'getAgentTranscript', { id: secondAgentId })
    continuedHandoff = entries.some(entry => entry.event?.extensionUiId === handoffId) && entries.some(entry => entry.message?.content === handoffResult)
    if (!continuedHandoff) await delay(50)
  }
  assert(continuedHandoff, 'The handoff did not settle and resume the original task')
  const repeatedHandoff = await fetch(baseUrl + '/api/respondBotExtensionUi', {
    method: 'POST', headers: { Authorization: 'Bearer ' + gatewayToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId: secondAgentId, id: handoffId, computerHandoff: true, confirmed: true }),
  })
  assert(repeatedHandoff.status === 410, 'The gateway did not report an already closed handoff as expired')
  let replacement = await restart()
  const restartDeadline = Date.now() + 5_000
  while (replacement.status === 409 && Date.now() < restartDeadline) {
    await delay(100)
    replacement = await restart()
  }
  assert(replacement.ok && (await replacement.json()).sandboxId === 'sandbox-restarted', 'The idle Bot runtime was not replaced')
  assert((await request(baseUrl, 'getBotBoxStatus', { agentId: secondAgentId })).sandboxId === 'sandbox-restarted', 'The restarted Worker binding was not saved')
  assert((await request(baseUrl, 'getBotBoxStatus', { agentId })).sandboxId === 'sandbox-smoke', 'Another Bot was affected by the restart')

  await request(baseUrl, 'sendPrompt', { agentId: secondAgentId, prompt: teachingPrompt, clientNonce: randomUUID(), acceptOnly: true, teachWorkflow: true, requireQuickBotReply: true,
    attachmentUploads: [{ filename: 'demonstration-1.jpg', contentBase64: Buffer.from([255, 216, 255, 217]).toString('base64') }] })
  await request(baseUrl, 'sendPrompt', { agentId: secondAgentId, prompt: teachingPrompt + ' Unapproved tool.', clientNonce: randomUUID(), acceptOnly: true })
  const teachDeadline = Date.now() + 8_000
  while (teachingReceipts.length < 3 && Date.now() < teachDeadline) await delay(50)
  assert(teachingReceipts.length === 3 && teachingReceipts[0].result.status === 'saved' && teachingReceipts[2].result.status === 'unavailable', 'The teaching save was not limited to the authorized turn')
  assert(teachingReceipts[0].result.workflow?.id === teachingReceipts[1].result.workflow?.id, 'A duplicate save produced another workflow')
  const taught = await workflows(secondAgentId, { action: 'list' })
  assert(taught.workflows.length === 1 && taught.workflows[0].body === teachingInstructions.body, 'The taught workflow was not saved to the selected Bot')
  assert((await workflows(agentId, { action: 'list' })).workflows.length === 0, 'A taught workflow leaked into another Bot')
  await workflows(secondAgentId, { action: 'delete', id: taught.workflows[0].id })

  const savedWorkflow = await workflows(secondAgentId, {
    action: 'import-text', markdown: '---\nname: Release checklist\n---\nCheck the release notes and reply with a release summary.',
  })
  assert(savedWorkflow.status === 'ok' && savedWorkflow.workflows.length === 1, 'The selected Bot did not import its workflow')
  const workflowId = savedWorkflow.workflows[0].id
  assert((await workflows(agentId, { action: 'list' })).workflows.length === 0, 'Another Bot could read the workflow')
  assert((await workflows(agentId, { action: 'delete', id: workflowId })).status === 'not-found', 'Another Bot could delete the workflow')
  await workflows(secondAgentId, { action: 'enable', id: workflowId, enabled: false })
  const runWorkflow = { action: 'run', id: workflowId, nonce: randomUUID() }
  assert((await workflows(secondAgentId, runWorkflow)).status === 'disabled', 'A disabled workflow could run')
  await workflows(secondAgentId, { action: 'enable', id: workflowId, enabled: true })
  assert((await workflows(secondAgentId, runWorkflow)).status === 'accepted', 'The off-screen Bot did not accept the workflow run')
  await workflows(secondAgentId, { action: 'enable', id: workflowId, enabled: false })
  assert((await workflows(secondAgentId, runWorkflow)).status === 'accepted', 'The retried run did not reuse its acceptance')
  const workflowDeadline = Date.now() + 8_000
  let workflowResult = false
  while (Date.now() < workflowDeadline) {
    const entries = await request(baseUrl, 'getAgentTranscript', { id: secondAgentId })
    workflowResult = entries.some(entry => entry.message?.content === 'The workflow checked the release notes.')
    if (workflowResult) break
    await delay(100)
  }
  assert(workflowResult, 'The workflow result did not reach the selected Bot transcript')
  assert(fullTurnPrompts.filter(prompt => prompt.includes('The user invoked the "Release checklist" workflow')).length === 1, 'The retried workflow ran more than once')
  assert(!(await request(baseUrl, 'getAgentTranscript', { id: agentId })).some(entry => entry.message?.content === 'The workflow checked the release notes.'), 'The workflow result appeared in another Bot transcript')
  assert((await workflows(secondAgentId, { action: 'delete', id: workflowId })).workflows.length === 0, 'The workflow was not deleted')

  const inactiveReceipt = await request(baseUrl, 'sendPrompt', {
    agentId: secondAgentId, prompt: inactiveReplyPrompt, acceptOnly: true,
    requireQuickBotReply: true, clientNonce: 'inactive-reply-fixture',
  })
  assert(inactiveReceipt.accepted, 'The inactive Bot did not accept the send')
  const inactiveReplyDeadline = Date.now() + 5_000
  let inactiveEntries = []
  while (Date.now() < inactiveReplyDeadline) {
    inactiveEntries = await request(baseUrl, 'getAgentTranscript', { id: secondAgentId })
    if (inactiveEntries.some(entry => entry.kind === 'send-message' && entry.message?.content === assistantText)) break
    await delay(50)
  }
  assert(inactiveEntries.some(entry => entry.kind === 'send-message' && entry.message?.content === assistantText), 'The inactive Bot lost its reply after accepting the send')

  const group = await request(baseUrl, 'createGroup', {
    name: 'Smoke Group',
    description: 'Group control-plane verification',
    memberAgentIds: [agentId, secondAgentId],
    externalId: '33333333-3333-4333-8333-333333333333',
  })
  const groupAgentId = group?.agent?.id
  assert(typeof groupAgentId === 'string' && groupAgentId.length > 0, 'createGroup did not return a group agent')
  const groupStream = await fetch(`${baseUrl}/api/bot/sendPrompt`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gatewayToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId: groupAgentId, prompt: 'hello group' }),
    signal: AbortSignal.timeout(30_000),
  })
  const groupStreamText = await groupStream.text()
  assert(groupStream.ok, `group prompt stream failed with HTTP ${groupStream.status}: ${groupStreamText.slice(0, 2000)}`)
  assert(!groupStreamText.includes(privateGroupDraft), 'Private text reached the group stream')
  const groupFrames = groupStreamText.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  assert(
    groupFrames.every((frame) => {
      const entry = frame.payload?.entry
      const content = entry?.message?.content ?? entry?.content
      return typeof content !== 'string' || !/^\s*\{\s*"message"\s*:\s*null\s*\}\s*$/.test(content)
    }),
    'An internal control marker reached the group stream',
  )
  assert(
    groupFrames.some((frame) => frame.channel === 'transcript'
      && frame.payload?.type === 'group-turn'
      && frame.payload?.phase === 'ended'),
    'the group stream did not end the group turn',
  )
  assert(
    groupFrames.some((frame) => frame.channel === 'transcript'
      && frame.payload?.entry?.kind === 'send-message'
      && frame.payload.entry.message?.content === assistantText),
    'the group stream did not deliver a member message',
  )
  assert(groupFrames.some(frame => frame.channel === 'transcript' && frame.payload?.type === 'group-member' && frame.payload?.member?.id), 'The group stream did not expose member activity')

  const groupFileRequest = {
    agentId: groupAgentId, prompt: '', clientNonce: 'group-attachment-only-fixture', acceptOnly: true, attachmentUploads: groupInput,
  }
  const groupFileReceipt = await request(baseUrl, 'sendPrompt', groupFileRequest)
  assert(groupFileReceipt.accepted, 'The group rejected an attachment-only send')
  const retryGroupFile = await request(baseUrl, 'sendPrompt', groupFileRequest)
  assert(retryGroupFile.entryId === groupFileReceipt.entryId, 'Retrying the group upload changed its receipt')
  const groupFileDeadline = Date.now() + 8_000
  let groupEntries = []
  while (Date.now() < groupFileDeadline) {
    groupEntries = await request(baseUrl, 'getAgentTranscript', { id: groupAgentId })
    if (groupUploadsObserved >= 2 && groupEntries.some(entry => entry.message?.file_name === groupOutput.filename)) break
    await delay(50)
  }
  assert(groupUploadsObserved >= 2, 'Both group members did not receive the uploaded bytes')
  for (const file of [...groupInput, groupOutput]) {
    const matching = groupEntries.filter(entry => (entry.file_name ?? entry.message?.file_name) === file.filename)
    assert(matching.length === 1, 'A group file was missing or duplicated')
    const [entry] = matching
    if (file === groupOutput) assert([agentId, secondAgentId].includes(entry.author?.id), 'The shared file is missing its member author')
    const download = await request(baseUrl, 'readBotAttachment', { agentId: groupAgentId, entryId: entry.id })
    assert(download?.filename === file.filename && download?.contentBase64 === file.contentBase64, 'The group attachment could not be downloaded')
    if (file.filename.endsWith('.wav')) assert(download.mediaType === 'audio/wav', 'The audio attachment lost its playback type')
  }

  await request(baseUrl, 'sendPrompt', {
    agentId: groupAgentId, prompt: groupFormPrompt, clientNonce: 'group-form-request-fixture', acceptOnly: true,
  })
  const groupFormDeadline = Date.now() + 8_000
  let groupFormEntry
  while (!groupFormEntry && Date.now() < groupFormDeadline) {
    const tail = await request(baseUrl, 'getAgentTranscriptTail', { id: groupAgentId, limit: 120 })
    groupFormEntry = tail.entries.find(entry => entry.message?.widget?.id === groupFormId)
    if (!groupFormEntry) await delay(50)
  }
  assert(groupFormEntry?.groupBotQuestion && !groupFormEntry.widgetDismissed && [agentId, secondAgentId].includes(groupFormEntry.author?.id), 'The pending group form did not appear with its member author')
  const answer = { group: true, id: groupFormId, value: JSON.stringify({ project: groupFormAnswer }) }
  await rejects(request(baseUrl, 'respondBotExtensionUi', { ...answer, agentId }), /410/)
  await request(baseUrl, 'respondBotExtensionUi', { ...answer, agentId: groupAgentId })
  while (Date.now() < groupFormDeadline) {
    groupEntries = await request(baseUrl, 'getAgentTranscript', { id: groupAgentId })
    if (groupEntries.some(entry => entry.message?.content === groupFormReply)) break
    await delay(50)
  }
  assert(groupEntries.some(entry => entry.message?.content === groupFormReply && entry.author?.id === groupFormEntry.author.id), 'The author did not continue after receiving the form answer')
  assert(groupEntries.filter(entry => entry.event?.extensionUiId === groupFormId).length === 1, 'The group form did not receive exactly one resolution')
  assert(!JSON.stringify(groupEntries).includes(groupFormAnswer), 'The group form answer leaked into the transcript')
  await rejects(request(baseUrl, 'respondBotExtensionUi', { ...answer, agentId: groupAgentId }), /410/)

  async function checkSpokenReply(agentId, prompt, nonce) {
    const accepted = await request(baseUrl, 'sendPrompt', { agentId, prompt, clientNonce: nonce, acceptOnly: true })
    assert(accepted?.accepted === true, 'The spoken reply request was not accepted')
    let replies = []
    const deadline = Date.now() + 8_000
    while (Date.now() < deadline) {
      const entries = await request(baseUrl, 'getAgentTranscript', { id: agentId })
      replies = entries.filter(entry => entry.message?.file_name === 'AI voice message.mp3')
      if (replies.length && speechReceipts === 2) break
      await delay(50)
    }
    assert(replies.length === 1, 'The conversation should contain exactly one new playable reply')
    const audio = await request(baseUrl, 'readBotAttachment', { agentId, entryId: replies[0].id })
    assert(audio?.mediaType === 'audio/mpeg' && audio.contentBase64 === synthesizedAudio.toString('base64'), 'The delivered reply did not retain its audio data')
  }

  await checkSpokenReply(agentId, spokenReplyPrompt, 'direct-spoken-reply')
  await checkSpokenReply(groupAgentId, spokenGroupPrompt, 'group-spoken-reply')
  assert(speechRequests === 2 && speechReceipts === 2, 'Replaying a tool call id synthesized speech twice')

  const status = await request(baseUrl, 'getBotBoxStatus', { agentId })
  assert(status?.state === 'running', 'getBotBoxStatus did not report a running box')
  await request(baseUrl, 'releaseBotBox', { agentId: secondAgentId })
  observationAt = Date.now() - 6_000
  const deadline = Date.now() + 45_000
  let reviewed
  let observedActiveRun = false
  while (Date.now() < deadline) {
    const state = await request(baseUrl, 'getInspirationState', { id: agentId })
    if (typeof state?.activeRun?.startedAtMs === 'number') {
      observedActiveRun = true
      releaseProactive()
    }
    reviewed = state?.ledger?.find(entry => entry.trigger === 'event')
    if (reviewed) break
    await delay(500)
  }
  assert(reviewed?.outcome === 'acted' && reviewed.messageCount === 1, 'An observed file did not trigger a delivered background result')
  assert(observedActiveRun, 'The in-progress proactive run was not reported')
  assert(!(await request(baseUrl, 'getInspirationState', { id: agentId })).activeRun, 'The completed run is still marked active')
  assert(proactiveManagementResolved, 'The background turn could not create a routine through its management tool')
  const persisted = await request(baseUrl, 'getAgentTranscript', { id: agentId })
  assert(persisted.some(entry => entry.kind === 'send-message' && entry.message?.content === proactiveText), 'The proactive result was not saved to the conversation')
  const meeting = { agentId, meetingId: randomUUID() }
  assert((await request(baseUrl, 'botMeeting', { ...meeting, action: 'finish', title: 'Weekly review', total: 1 })).status === 'invalid', 'An empty meeting should not be saved')
  const part = { ...meeting, action: 'part', index: 0, durationMs: 1200, upload: { filename: 'Review.wav', contentBase64: voiceBytes } }
  assert((await request(baseUrl, 'botMeeting', part)).status === 'saved', 'Meeting recording was not saved')
  assert((await request(baseUrl, 'botMeeting', part)).status === 'saved', 'Meeting recording could not be retried')
  assert((await request(baseUrl, 'botMeeting', { ...meeting, action: 'finish', title: 'Weekly review', total: 1 })).status === 'saved', 'Meeting recap was not saved')
  const meetingPart = await request(baseUrl, 'botMeeting', { ...meeting, action: 'read', index: 0 })
  assert(meetingPart?.title === 'Weekly review' && meetingPart.speech.text === recognizedSpeech, 'Meeting transcript was not stored with its recording')
  const meetingAudio = await request(baseUrl, 'readBotAttachment', { agentId, entryId: 'meeting-' + meeting.meetingId + '-part-0' })
  assert(meetingAudio?.contentBase64 === voiceBytes && meetingAudio.mediaType === 'audio/wav', 'Saved meeting audio cannot be played')
  const deniedMeeting = await request(baseUrl, 'botMeeting', { ...meeting, agentId: secondAgentId, action: 'read', index: 0 })
  assert(deniedMeeting.status === 'missing', 'A meeting became visible in another Bot conversation')
  await request(baseUrl, 'sendPrompt', {
    agentId, prompt: 'Summarize the saved meeting ' + meeting.meetingId + '.', clientNonce: 'meeting-summary-fixture', acceptOnly: true,
  })
  let summarized = false
  const summaryDeadline = Date.now() + 8_000
  while (!summarized && Date.now() < summaryDeadline) {
    const entries = await request(baseUrl, 'getAgentTranscript', { id: agentId })
    summarized = entries.some(entry => entry.kind === 'send-message' && entry.message?.content === meetingSummary)
    if (!summarized) await delay(50)
  }
  assert(summarized, 'Meeting summary did not reach the conversation')
  const history = await request(baseUrl, 'searchBotHistory', { agentIds: [agentId, groupAgentId], query: 'launch schedule' })
  assert(history.some(hit => hit.agentId === agentId && hit.kind === 'attachment' && hit.entryId === 'meeting-' + meeting.meetingId + '-part-0'), 'Meeting transcription was not searchable')
  assert(history.some(hit => hit.agentId === agentId && hit.kind === 'message' && hit.snippet.includes(meetingSummary)), 'Meeting summary was not searchable')
  const attachments = await request(baseUrl, 'searchBotHistory', { agentIds: [groupAgentId], query: 'voice message.mp3' })
  assert(attachments.length === 1 && attachments[0].agentId === groupAgentId && attachments[0].kind === 'attachment', 'Attachment search was not scoped to the group')
  await request(baseUrl, 'sendPrompt', {
    agentId, prompt: delegatedParentPrompt, clientNonce: 'delegate-task-smoke-fixture', acceptOnly: true,
  })
  const delegatedDeadline = Date.now() + 8_000
  while (!delegatedId && Date.now() < delegatedDeadline) await delay(50)
  assert(typeof delegatedId === 'string', 'The Bot did not start a delegated task')
  const running = await request(baseUrl, 'getAsyncTasks', { id: agentId })
  assert(running.some(task => task.id === delegatedId && task.status === 'running'), 'The running subagent was not visible in the parent tasks')
  assert(!(await request(baseUrl, 'getSubagents', { id: groupAgentId })).some(task => task.subagentId === delegatedId), 'The subagent leaked into another conversation')
  releaseDelegated()
  let finished
  while (!finished && Date.now() < delegatedDeadline) {
    const subagents = await request(baseUrl, 'getSubagents', { id: agentId })
    finished = subagents.find(task => task.subagentId === delegatedId && task.status === 'done')
    if (!finished) await delay(50)
  }
  assert(finished, 'The subagent did not finish its background task')
  const result = await request(baseUrl, 'getConversationOutline', { parentAgentId: agentId, id: delegatedId })
  assert(result.some(item => item.kind === 'subagent-result' && item.text === delegatedResult), 'The subagent did not save its final findings')

  const released = await request(baseUrl, 'releaseBotBox', { agentId })
  assert(released?.released === true, 'releaseBotBox did not release the binding')
  const afterRelease = await request(baseUrl, 'getBotBoxStatus', { agentId })
  assert(afterRelease?.state === 'absent', 'getBotBoxStatus still reports a released box')
  assert(!errors.includes('[slate][turn] agent run failed'), 'The host failed while settling a Bot turn')

  process.stdout.write('ok   OpenLink Bot control plane: direct, group, proactive and workflow message delivery\n')
} catch (error) {
  process.stderr.write(`FAIL OpenLink Bot control plane: ${error instanceof Error ? error.message : String(error)}\n`)
  if (output.trim()) process.stderr.write(`${output.trim()}\n`)
  if (errors.trim()) process.stderr.write(`${errors.trim()}\n`)
  process.exitCode = 1
} finally {
  resolveForm()
  resolveAttachment()
  resolveMeetingRead()
  releaseProactive()
  releaseDelegated()
  resolveHandoff()
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    delay(10_000).then(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }),
  ])
  await new Promise((resolve) => substrate.close(resolve))
  rmSync(dataRoot, { recursive: true, force: true })
}
