import { BOT_ATTACHMENT_MAX_BYTES } from './bot-attachments.ts'
import { resolveBotAudioEndpoint } from './bot-audio-endpoint.ts'

export type BotSpeechResult = { status: 'generated'; audio: Buffer }
  | { status: 'invalid' | 'failed' | 'too-large' }

export function createBotSpeechSynthesizer(environment: NodeJS.ProcessEnv = process.env) {
  const endpoint = resolveBotAudioEndpoint(environment.OPENLINK_WORK_HOST_SPEECH_BASE_URL, 'speech')
  const model = environment.OPENLINK_WORK_HOST_SPEECH_MODEL?.trim()
  const voice = environment.OPENLINK_WORK_HOST_SPEECH_VOICE?.trim()
  const token = environment.OPENLINK_WORK_HOST_SPEECH_API_KEY?.trim()
  if (!endpoint || !model || !voice) return undefined

  return async (input: unknown, signal: AbortSignal): Promise<BotSpeechResult> => {
    if (typeof input !== 'string' || !input.trim() || input.length > 4_000) return { status: 'invalid' }
    if (signal.aborted) return { status: 'failed' }
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify({ model, voice, input: input.trim(), response_format: 'mp3' }),
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
      })
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        return { status: 'failed' }
      }
      const reader = response.body.getReader()
      try {
        const chunks: Uint8Array[] = []
        let length = 0
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          length += value.byteLength
          if (length > BOT_ATTACHMENT_MAX_BYTES) {
            await reader.cancel()
            return { status: 'too-large' }
          }
          chunks.push(value)
        }
        return length ? { status: 'generated', audio: Buffer.concat(chunks, length) } : { status: 'failed' }
      } finally {
        reader.releaseLock()
      }
    } catch {
      return { status: 'failed' }
    }
  }
}
