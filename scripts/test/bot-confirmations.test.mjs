import assert from 'node:assert/strict'
import test from 'node:test'

import { parseBotQuestionWidget, pendingBotConfirmations, pendingBotConfirmationsFromWorkHostEntries } from '../../lib/bot-confirmations.ts'
import { normalizeWorkHostTranscript, BotEventAccumulator } from '../../lib/bot-transcript.ts'

function confirmation(id, overrides = {}) {
  return {
    version: 1,
    id: `event-${id}`,
    sequence: 1,
    sessionId: 'BOTSESSION1',
    timestamp: '2026-01-01T00:00:00Z',
    source: 'pi',
    type: 'confirmation.requested',
    confirmationId: id,
    title: 'Run command',
    message: 'rm -rf node_modules',
    inputKind: 'confirm',
    confirmationKind: 'approval',
    ...overrides,
  }
}

function resolved(id) {
  return {
    version: 1,
    id: `event-resolved-${id}`,
    sequence: 2,
    sessionId: 'BOTSESSION1',
    timestamp: '2026-01-01T00:00:01Z',
    source: 'pi',
    type: 'confirmation.resolved',
    confirmationId: id,
    approved: true,
  }
}

test('unresolved Bot approvals survive replay while resolved requests do not', () => {
  const pending = pendingBotConfirmations([
    confirmation('exec:1'),
    confirmation('exec:2'),
    resolved('exec:1'),
  ])
  assert.deepEqual(pending.map((request) => request.id), ['exec:2'])
  assert.equal(pending[0].confirmationKind, 'approval')
  assert.equal(pending[0].inputKind, 'confirm')
})

test('malformed confirmation ids are not rendered or resolved', () => {
  const pending = pendingBotConfirmations([confirmation('../escape')])
  assert.deepEqual(pending, [])
})

test('Work-host question widgets stay pending until a resolution event', () => {
  const question = {
    id: 't1s0',
    kind: 'send-message',
    timestampMs: 1,
    message: {
      type: 'widget',
      widget: { kind: 'bot-question', id: 'dialog-1', method: 'select', title: 'Pick one', prompt: 'Which target?', options: ['staging', 'prod'] },
    },
  }
  assert.deepEqual(pendingBotConfirmationsFromWorkHostEntries([question]), [{
    id: 'dialog-1',
    title: 'Pick one',
    message: 'Which target?',
    options: ['staging', 'prod'],
    inputKind: 'select',
    confirmationKind: 'question',
  }])
  assert.deepEqual(pendingBotConfirmationsFromWorkHostEntries([
    question,
    { id: 'resolved-1', kind: 'event', event: { type: 'confirmation-resolved', extensionUiId: 'dialog-1' }, timestampMs: 2 },
  ]), [])
})

test('the Bot stream surfaces confirmation boundaries without waiting for a reload', () => {
  const accumulator = new BotEventAccumulator()
  const requested = accumulator.consume(confirmation('exec:3'))
  assert.ok(requested.updates.some((update) => update.type === 'confirmation' && update.request.id === 'exec:3'))

  const resolvedUpdate = accumulator.consume(resolved('exec:3'))
  assert.ok(resolvedUpdate.updates.some((update) => update.type === 'confirmation-resolved' && update.id === 'exec:3'))
})

test('a computer handoff survives transcript hydration until it is completed', () => {
  const card = { id: 'computer-card', kind: 'send-message', timestampMs: 1, message: {
    type: 'widget', widget: { kind: 'bot-question', id: 'takeover-1', method: 'computer-handoff', title: 'Computer handoff', prompt: 'Choose an account.' },
  } }
  const [request] = pendingBotConfirmationsFromWorkHostEntries([card])
  assert.equal(request.inputKind, 'computer-handoff')
  assert.equal(normalizeWorkHostTranscript([card])[0].confirmation.inputKind, 'computer-handoff')
  const resolution = { id: 'done', kind: 'event', timestampMs: 2, event: { type: 'confirmation-resolved', extensionUiId: 'takeover-1' } }
  assert.deepEqual(pendingBotConfirmationsFromWorkHostEntries([card, resolution]), [])
  assert.equal(normalizeWorkHostTranscript([card, resolution])[0].confirmation.status, 'answered')
})

test('a multi-field form survives normalization and closes on a durable resolution', () => {
  const fields = [
    { id: 'project', label: 'Project', kind: 'text', required: true, placeholder: 'Enter a name' },
    { id: 'stage', label: 'Stage', kind: 'select', required: false, options: ['Draft', 'Review'] },
  ]
  const entry = {
    id: 'form-entry', kind: 'send-message', timestampMs: 1,
    message: { type: 'widget', widget: { kind: 'bot-question', id: 'dialog-form', method: 'form', title: 'Project details', fields } },
  }
  const form = normalizeWorkHostTranscript([entry])[0]
  assert.deepEqual(form.confirmation.fields, fields)
  assert.equal(form.confirmation.status, 'pending')
  assert.deepEqual(pendingBotConfirmationsFromWorkHostEntries([entry])[0].fields, fields)
  assert.equal(normalizeWorkHostTranscript([entry, {
    id: 'resolved-form', kind: 'event', event: { type: 'confirmation-resolved', extensionUiId: 'dialog-form' }, timestampMs: 2,
  }])[0].confirmation.status, 'answered')
})

test('vault question projection keeps the origin and excludes credential values', () => {
  const card = { kind: 'bot-question', id: 'vault-one', method: 'vault-login', title: 'Example', origin: 'https://example.com' }
  assert.deepEqual(parseBotQuestionWidget({ ...card, password: 'fixture-value' }), {
    id: 'vault-one', title: 'Example', inputKind: 'vault-login', vaultOrigin: 'https://example.com', confirmationKind: 'question',
  })
  assert.equal(parseBotQuestionWidget({ ...card, origin: 'https://example.com/login' }), null)
  assert.equal(parseBotQuestionWidget({ ...card, origin: 'http://example.com' }), null)
})
