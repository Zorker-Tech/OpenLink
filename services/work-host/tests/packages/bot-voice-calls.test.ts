import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createBotVoiceCalls } from '../../source/host/bot/bot-voice-calls.ts'

const offer = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'
const config = {
  OPENLINK_WORK_HOST_REALTIME_BASE_URL: 'https://realtime.example.test/v1/',
  OPENLINK_WORK_HOST_REALTIME_MODEL: 'fixture-model',
  OPENLINK_WORK_HOST_REALTIME_VOICE: 'fixture-voice',
  OPENLINK_WORK_HOST_REALTIME_API_KEY: 'fixture-key',
}

test('sets up a scoped call and writes a single end event on hangup', async t => {
  const requests: string[] = []
  const append = t.mock.fn(async () => undefined)
  const recent = t.mock.fn(() => [
    { kind: 'message', role: 'user', content: 'Earlier visible message' },
    { kind: 'message', role: 'user', content: '[SLATE_HIDDEN_PROMPT] private internal context' },
    { kind: 'send-message', message: { type: 'text', content: 'Earlier answer' } },
  ])
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    requests.push(url.pathname)
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-key')
    if (url.pathname.endsWith('/hangup')) return new Response(null, { status: 204 })
    assert.equal(url.href, 'https://realtime.example.test/v1/realtime/calls')
    const form = init.body as FormData
    assert.equal(form.get('sdp'), offer)
    const session = JSON.parse(String(form.get('session')))
    assert.equal(session.model, 'fixture-model')
    assert.equal(session.audio.output.voice, 'fixture-voice')
    assert.match(session.instructions, /Earlier visible message/)
    assert.doesNotMatch(session.instructions, /private internal context/)
    return new Response(offer, { status: 201, headers: { location: '/v1/realtime/calls/rtc_fixture' } })
  })

  let time = 100
  const voice = createBotVoiceCalls({ recent, append }, config, () => time)
  const input = { agentId: 'agent-one', userId: 'account', callId: randomUUID(), offer }
  assert.deepEqual(await voice({ action: 'status' }), { status: 'available' })
  assert.deepEqual(await voice({ ...input, action: 'start' }), { status: 'accepted', answer: offer })
  assert.deepEqual(await voice({ ...input, callId: randomUUID(), action: 'start' }), { status: 'busy' })
  assert.deepEqual(await voice({ ...input, userId: 'other-account', action: 'end' }), { status: 'ended' })
  assert.deepEqual(await voice({ ...input, agentId: 'other-agent', action: 'end' }), { status: 'ended' })
  assert.equal(append.mock.callCount(), 0)

  assert.deepEqual(await voice({ ...input, action: 'connected' }), { status: 'connected' })
  time += 2_500
  assert.deepEqual(await Promise.all([
    voice({ ...input, action: 'end' }), voice({ ...input, action: 'end' }),
  ]), [{ status: 'ended' }, { status: 'ended' }])
  assert.deepEqual(append.mock.calls[0]?.arguments, [input.agentId, [{
    id: 'voice-call-' + input.callId, kind: 'event', timestampMs: 2600,
    event: { type: 'bot-voice-call', reason: 'hangup', durationMs: 2500 },
  }]])
  assert.equal(append.mock.callCount(), 1)
  assert.deepEqual(requests, ['/v1/realtime/calls', '/v1/realtime/calls/rtc_fixture/hangup'])
})

test('hangs up a provider call that answers after setup is cancelled', async t => {
  let answer!: (value: Response) => void
  let requested!: () => void
  const dialStarted = new Promise<void>(resolve => { requested = resolve })
  const fetch = t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname.endsWith('/hangup')) return new Response(null, { status: 204 })
    const pending = new Promise<Response>(resolve => { answer = resolve })
    requested()
    return pending
  })
  const append = t.mock.fn(async () => undefined)
  const voice = createBotVoiceCalls({ recent: () => [], append }, config)
  const input = { agentId: 'agent-one', userId: 'account', callId: randomUUID(), offer }
  assert.deepEqual(await voice({ ...input, action: 'start', offer: offer + 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' }), { status: 'invalid' })
  const pending = voice({ ...input, action: 'start' })
  await dialStarted
  assert.deepEqual(await voice({ ...input, action: 'end' }), { status: 'ended' })
  answer(new Response(offer, { status: 201, headers: { location: '/v1/realtime/calls/rtc_fixture' } }))
  assert.deepEqual(await pending, { status: 'ended' })
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(append.mock.callCount(), 0)
})
