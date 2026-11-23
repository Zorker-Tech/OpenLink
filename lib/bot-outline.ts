import { OPTIMISTIC_USER_ENTRY_PREFIX, type BotTranscriptEntry } from './bot-transcript.ts'
import { isBotControlLabel } from '../services/work-host/source/shared/bot-delivery-text.ts'

export type BotOutlineItem = {
  id: string
  timestampMs: number
  kind: 'user' | 'reply' | 'attachment' | 'activity' | 'question' | 'meeting' | 'call'
  text: string
  author?: string
}

export function buildBotOutline(entries: readonly BotTranscriptEntry[]): BotOutlineItem[] {
  return entries.flatMap<BotOutlineItem>(entry => {
    if (entry.id.startsWith(OPTIMISTIC_USER_ENTRY_PREFIX) || entry.streaming) return []
    const position = { id: entry.id, timestampMs: entry.timestampMs }
    if (entry.kind === 'user-message' || entry.kind === 'agent-message') {
      const author = entry.kind === 'agent-message' ? entry.author?.name : undefined
      const text = (entry.attachment?.name ?? entry.content).trim().replace(/\s+/g, ' ')
      if (!text || isBotControlLabel(text)) return []
      return [{
        ...position,
        kind: entry.attachment ? 'attachment' : entry.kind === 'user-message' ? 'user' : 'reply',
        text: text.slice(0, 200),
        ...(author ? { author } : {}),
      }]
    }
    if (entry.kind === 'confirmation') {
      return [{ ...position, kind: 'question', text: entry.confirmation.title, ...(entry.author ? { author: entry.author.name } : {}) }]
    }
    if (entry.kind === 'activity' && entry.activity.status !== 'running') return [{ ...position, kind: 'activity', text: entry.activity.label }]
    if (entry.kind === 'system') {
      if (entry.event.type === 'meeting') return [{ ...position, kind: 'meeting', text: entry.event.title }]
      if (entry.event.type === 'voice-call') return [{ ...position, kind: 'call', text: '' }]
    }
    return []
  })
}
