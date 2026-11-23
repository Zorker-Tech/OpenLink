import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BOT_ATTACHMENT_MAX_BYTES } from '../../source/host/bot/bot-attachments.ts'
import { createBotSpeechSynthesizer } from '../../source/host/bot/bot-speech.ts'

const environment = {
  OPENLINK_WORK_HOST_SPEECH_BASE_URL: 'https://speech.example.test/version/',
  OPENLINK_WORK_HOST_SPEECH_MODEL: 'speech-fixture',
  OPENLINK_WORK_HOST_SPEECH_VOICE: 'fixture-voice',
  OPENLINK_WORK_HOST_SPEECH_API_KEY: 'fixture-secret',
}

test('sends only the requested speech and accepts bounded audio', async (t) => {
  const audio = Buffer.from('49443304000000000000fffb9064', 'hex')
  const request = t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, 'https://speech.example.test/version/audio/speech')
    assert.equal(init.redirect, 'error')
    assert.deepEqual(init.headers, { 'Content-Type': 'application/json', Authorization: 'Bearer ' + environment.OPENLINK_WORK_HOST_SPEECH_API_KEY })
    assert.deepEqual(JSON.parse(String(init.body)), {
      model: 'speech-fixture', voice: 'fixture-voice', input: 'The review starts at ten.', response_format: 'mp3',
    })
    return new Response(audio, { headers: { 'Content-Type': 'audio/mpeg' } })
  })
  const synthesize = createBotSpeechSynthesizer(environment)!
  assert.deepEqual(await synthesize('   ', new AbortController().signal), { status: 'invalid' })
  assert.deepEqual(await synthesize('The review starts at ten.', AbortSignal.abort()), { status: 'failed' })
  assert.equal(request.mock.callCount(), 0)
  assert.deepEqual(await synthesize(' The review starts at ten. ', new AbortController().signal), { status: 'generated', audio })
  assert.equal(request.mock.callCount(), 1)
})

test('stops oversize responses and keeps provider errors private', async (t) => {
  let cancelled = false
  const request = t.mock.method(globalThis, 'fetch', async () =>
    new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(BOT_ATTACHMENT_MAX_BYTES + 1)) },
      cancel() { cancelled = true },
    })))
  const synthesize = createBotSpeechSynthesizer(environment)!
  assert.deepEqual(await synthesize('Reply', new AbortController().signal), { status: 'too-large' })
  assert.equal(cancelled, true)
  request.mock.mockImplementation(async () => new Response('private diagnostics', { status: 429 }))
  assert.deepEqual(await synthesize('Reply', new AbortController().signal), { status: 'failed' })
  assert.equal(createBotSpeechSynthesizer({}), undefined)
  assert.equal(createBotSpeechSynthesizer({ ...environment, OPENLINK_WORK_HOST_SPEECH_BASE_URL: 'http://not-local.example.test' }), undefined)
})
