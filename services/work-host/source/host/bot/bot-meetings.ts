import { createHash, randomUUID } from 'node:crypto'
import { createBotAudioTranscriber } from './bot-audio-transcription.ts'
import { storeBotMeetingAudio } from './bot-attachments.ts'
import { record } from './bot-connector-store.ts'

type TranscriptPort = {
  read(agentId: string): Promise<unknown>
  append(agentId: string, entries: Record<string, unknown>[]): Promise<unknown>
}

const meetingIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const maxParts = 40

function meetingEntries(entries: unknown, id: string) {
  return Array.isArray(entries) ? entries.map(record).filter(entry =>
    entry.id === 'meeting-' + id || record(entry.meeting).id === id) : []
}

export function readBotMeeting(entries: unknown, meetingId: unknown, index?: unknown) {
  if (typeof meetingId !== 'string' || !meetingIdPattern.test(meetingId)) return { status: 'invalid' }
  const matched = meetingEntries(entries, meetingId)
  const recap = matched.find(entry => entry.id === 'meeting-' + meetingId && record(entry.event).type === 'bot-meeting')
  if (!recap) return { status: 'missing' }
  const meeting = record(recap.event)
  if (index !== undefined && (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= Number(meeting.total))) return { status: 'invalid' }
  const part = index === undefined ? undefined : matched.find(entry => record(entry.meeting).index === index)
  return { status: 'done', title: meeting.title, total: meeting.total,
    ...(index !== undefined ? { speech: part ? record(record(part.meeting).speech) : { status: 'unavailable' } } : {}) }
}

export function createBotMeetings(transcript: TranscriptPort, now = Date.now) {
  const transcribe = createBotAudioTranscriber()
  const pending = new Map<string, Promise<Record<string, unknown>>>()

  return async (input: unknown) => {
    const { action, agentId, meetingId, title, index, total, durationMs, upload } = record(input)
    if (typeof agentId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(agentId) ||
      typeof meetingId !== 'string' || !meetingIdPattern.test(meetingId)) return { status: 'invalid' }
    const recapId = 'meeting-' + meetingId
    if (action === 'read') return readBotMeeting(await transcript.read(agentId), meetingId, index)

    const operate = async (): Promise<Record<string, unknown>> => {
      const entries = meetingEntries(await transcript.read(agentId), meetingId)
      const recap = entries.find(entry => entry.id === recapId)
      const parts = entries.filter(entry => entry.kind === 'user-attachment')
      if (action === 'finish') {
        if (recap) return { status: 'saved' }
        if (typeof title !== 'string' || !title.trim() || title.length > 100 || typeof total !== 'number' ||
          !Number.isInteger(total) || total < 1 || total > maxParts || parts.length !== total ||
          !Array.from({ length: total }, (_, index) => parts.some(entry => record(entry.meeting).index === index)).every(Boolean)) {
          return { status: 'invalid' }
        }
        const durationMs = parts.reduce((sum, part) => sum + Number(record(part.meeting).durationMs), 0)
        await transcript.append(agentId, [{
          id: recapId, kind: 'event', timestampMs: now(), event: { type: 'bot-meeting', title: title.trim(), total, durationMs },
        }])
        return { status: 'saved' }
      }
      if (action !== 'part' || typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= maxParts ||
        typeof durationMs !== 'number' || !Number.isInteger(durationMs) || durationMs < 1 || durationMs > 120_000) {
        return { status: 'invalid' }
      }
      const entryId = recapId + '-part-' + index
      if (parts.some(entry => entry.id === entryId)) return { status: 'saved' }
      if (recap) return { status: 'invalid' }
      const { path, name, mediaType, data } = await storeBotMeetingAudio(agentId, upload)
      const [speech] = JSON.parse(await transcribe([{
        type: 'file', filename: name, mediaType, sizeBytes: data.length, uploadId: randomUUID(),
        batchId: meetingId, sha256: createHash('sha256').update(data).digest('hex'),
        contentBase64: data.toString('base64'),
      }], new AbortController().signal) ?? '[]')
      await transcript.append(agentId, [{
        id: entryId, kind: 'user-attachment', file_path: path, file_name: name, timestampMs: now(),
        batchId: recapId, meeting: { id: meetingId, index, durationMs, speech: speech ?? { status: 'unavailable' } },
      }])
      return { status: 'saved' }
    }

    if (action !== 'part' && action !== 'finish') return { status: 'invalid' }
    const key = agentId + ':' + meetingId
    const previous = pending.get(key)
    const operation = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(operate)
    pending.set(key, operation)
    try {
      return await operation
    } finally {
      if (pending.get(key) === operation) pending.delete(key)
    }
  }
}
