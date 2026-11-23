import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBotAudioTranscriber } from '../../source/host/bot/bot-audio-transcription.ts'

const voice = {
  type: 'file' as const,
  filename: '语音.weba',
  mediaType: 'audio/webm',
  uploadId: 'upload',
  batchId: 'batch',
  sizeBytes: 4,
  sha256: 'audio-hash',
  contentBase64: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).toString('base64'),
}
const settings = {
  OPENLINK_WORK_HOST_TRANSCRIPTION_BASE_URL: 'https://speech.example.test/version/',
  OPENLINK_WORK_HOST_TRANSCRIPTION_MODEL: 'speech-fixture',
  OPENLINK_WORK_HOST_TRANSCRIPTION_API_KEY: 'service-token',
}

test('uses only configured audio inputs and preserves names while sharing duplicate requests', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url: URL, request: RequestInit) => {
    assert.equal(url.href, 'https://speech.example.test/version/audio/transcriptions')
    assert.equal(request.redirect, 'error')
    assert.deepEqual(request.headers, { Authorization: 'Bearer service-token' })
    const form = request.body as FormData
    assert.equal(form.get('model'), 'speech-fixture')
    const file = form.get('file') as File
    assert.equal(file.name, 'recording.webm')
    assert.equal(file.type, 'audio/webm')
    assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'), voice.contentBase64)
    return Response.json({ text: ' 请检查日程。 ' })
  })
  const transcribe = createBotAudioTranscriber(settings)
  const result = await transcribe([voice, { ...voice, filename: 'same.weba' }, { ...voice, mediaType: 'text/plain' }], new AbortController().signal)
  assert(result)
  assert.deepEqual(JSON.parse(result), [
    { filename: voice.filename, status: 'transcribed', text: '请检查日程。' },
    { filename: 'same.weba', status: 'transcribed', text: '请检查日程。' },
  ])
  assert.equal(fetch.mock.callCount(), 1)
})

test('reports provider failures and missing configuration without inventing text', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('private provider diagnostics', { status: 429 }))
  const signal = new AbortController().signal
  assert.equal(await createBotAudioTranscriber({})([], signal), undefined)
  assert.equal(await createBotAudioTranscriber(settings)([voice], AbortSignal.abort()), undefined)
  assert.deepEqual(JSON.parse((await createBotAudioTranscriber({ ...settings, OPENLINK_WORK_HOST_TRANSCRIPTION_BASE_URL: 'http://speech.example.test' })([voice], signal))!), [
    { filename: voice.filename, status: 'unavailable' },
  ])
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(JSON.parse((await createBotAudioTranscriber(settings)([voice], signal))!), [
    { filename: voice.filename, status: 'failed' },
  ])
  fetch.mock.mockImplementation(async () => Response.json({ text: '  ' }))
  assert.deepEqual(JSON.parse((await createBotAudioTranscriber(settings)([voice], signal))!), [
    { filename: voice.filename, status: 'no-speech' },
  ])
})
