import type { PiWorkerPromptInput } from './pi-worker-client.ts'

type WorkerAttachment = NonNullable<PiWorkerPromptInput['attachments']>[number]
type AudioAttachment = Extract<WorkerAttachment, { type: 'file' }>
type Transcript = { filename: string; status: 'transcribed'; text: string }
  | { filename: string; status: 'unavailable' | 'failed' | 'unsupported-format' | 'no-speech' }

const extensions: Readonly<Record<string, string>> = {
  'audio/flac': 'flac',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/webm': 'webm',
}

const maxResponseBytes = 192 * 1024
const maxTranscriptLength = 10_000

function transcriptionEndpoint(baseUrl: string | undefined): URL | null {
  if (!baseUrl?.trim()) return null
  try {
    const url = new URL(baseUrl)
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) return null
    url.pathname = url.pathname.replace(/\/+$/, '') + '/audio/transcriptions'
    return url
  } catch {
    return null
  }
}

async function responseText(response: Response): Promise<string> {
  if (!response.body) throw new Error('Transcription response was empty')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let result = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxResponseBytes) {
        await reader.cancel()
        throw new Error('Transcription response was too large')
      }
      result += decoder.decode(value, { stream: true })
    }
    const parsed = JSON.parse(result + decoder.decode()) as { text?: unknown } | null
    if (typeof parsed?.text !== 'string') throw new Error('Transcription response lacked text')
    const text = parsed.text.trim()
    return text.length > maxTranscriptLength ? text.slice(0, maxTranscriptLength) + ' [truncated]' : text
  } finally {
    reader.releaseLock()
  }
}

export function createBotAudioTranscriber(environment: NodeJS.ProcessEnv = process.env) {
  const endpoint = transcriptionEndpoint(environment.OPENLINK_WORK_HOST_TRANSCRIPTION_BASE_URL)
  const model = environment.OPENLINK_WORK_HOST_TRANSCRIPTION_MODEL?.trim()
  const token = environment.OPENLINK_WORK_HOST_TRANSCRIPTION_API_KEY?.trim()

  async function transcribe(audio: AudioAttachment, signal: AbortSignal): Promise<Transcript> {
    const filename = audio.filename
    const extension = extensions[audio.mediaType]
    if (!extension) return { filename, status: 'unsupported-format' }
    if (!endpoint || !model) return { filename, status: 'unavailable' }
    try {
      const body = new FormData()
      const bytes = new Uint8Array(Buffer.from(audio.contentBase64, 'base64'))
      body.set('file', new Blob([bytes], { type: audio.mediaType }), 'recording.' + extension)
      body.set('model', model)
      body.set('response_format', 'json')
      const result = await fetch(endpoint, {
        method: 'POST',
        ...(token ? { headers: { Authorization: 'Bearer ' + token } } : {}),
        body,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      })
      if (!result.ok) {
        await result.body?.cancel().catch(() => undefined)
        return { filename, status: 'failed' }
      }
      const text = await responseText(result)
      return text ? { filename, status: 'transcribed', text } : { filename, status: 'no-speech' }
    } catch {
      return { filename, status: 'failed' }
    }
  }

  return async (attachments: readonly WorkerAttachment[], signal: AbortSignal): Promise<string | undefined> => {
    const audio = attachments.filter((attachment): attachment is AudioAttachment =>
      attachment.type === 'file' && attachment.mediaType.startsWith('audio/'))
    if (!audio.length || signal.aborted) return undefined
    const byHash = new Map<string, Promise<Transcript>>()
    const transcriptions = await Promise.all(audio.map(async attachment => {
      const key = attachment.mediaType + ':' + attachment.sha256
      const existing = byHash.get(key)
      const result = existing ?? transcribe(attachment, signal)
      byHash.set(key, result)
      return { ...await result, filename: attachment.filename }
    }))
    return JSON.stringify(transcriptions)
  }
}
