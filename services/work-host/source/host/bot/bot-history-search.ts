import { setImmediate } from 'node:timers/promises'
import { isBotControlLabel } from '../../shared/bot-delivery-text.ts'
import { buildContentSnippet } from '../extensions/content-search/agent-content-search.ts'
import { botAttachmentReference } from './bot-attachments.ts'
import { record } from './bot-connector-store.ts'

export type BotHistoryHit = {
  agentId: string
  entryId: string
  timestampMs: number
  kind: 'message' | 'attachment'
  snippet: string
}

type HistoryPage = {
  entries: readonly unknown[]
  nextBeforeSeq?: number
}

function matchEntry(agentId: string, value: unknown, query: string): BotHistoryHit | null {
  const entry = record(value)
  if (typeof entry.id !== 'string' || !entry.id || entry.hiddenOutboundAgentPeerMessage === true ||
    entry.isStreaming === true || entry.streaming === true) return null
  const message = record(entry.message)
  const timestampMs = typeof entry.timestampMs === 'number' && Number.isFinite(entry.timestampMs) ? entry.timestampMs : 0
  const attachment = botAttachmentReference(entry)
  if (attachment) {
    const speech = record(record(entry.meeting).speech)
    const statedName = entry.kind === 'user-attachment' ? entry.file_name : message.file_name
    const name = typeof statedName === 'string' ? statedName : /^\w+:\/\//.test(attachment.path) ? '' : attachment.name
    const snippet = buildContentSnippet(name, query) ??
      (speech.status === 'transcribed' && typeof speech.text === 'string' ? buildContentSnippet(speech.text, query) : null)
    return snippet ? { agentId, entryId: entry.id, timestampMs, kind: 'attachment', snippet } : null
  }
  const body =
    entry.kind === 'message' && (entry.role === 'user' || entry.role === 'assistant') && entry.channel !== 'github' && entry.channel !== 'slack' ? entry.content
      : entry.kind === 'send-message' && message.type === 'text' ? message.content
        : undefined
  if (typeof body !== 'string' || isBotControlLabel(body)) return null
  const snippet = buildContentSnippet(body, query)
  return snippet ? { agentId, entryId: entry.id, timestampMs, kind: 'message', snippet } : null
}

export async function searchBotHistory(
  input: unknown,
  readPage: (agentId: string, beforeSeq?: number) => HistoryPage,
): Promise<BotHistoryHit[]> {
  const { agentIds, query } = record(input)
  if (!Array.isArray(agentIds) || agentIds.length > 1_000 || typeof query !== 'string' || query.length > 160) return []
  const normalized = query.trim().replace(/\s+/g, ' ').toLowerCase()
  if (!normalized) return []
  const limit = 30
  let results: BotHistoryHit[] = []
  for (const agentId of new Set(agentIds)) {
    if (typeof agentId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(agentId)) continue
    let beforeSeq: number | undefined
    let matches: BotHistoryHit[] = []
    for (;;) {
      const page = readPage(agentId, beforeSeq)
      for (const entry of page.entries) {
        const match = matchEntry(agentId, entry, normalized)
        if (match) matches.push(match)
      }
      matches = matches.sort((left, right) => right.timestampMs - left.timestampMs).slice(0, limit)
      if (!page.nextBeforeSeq || (beforeSeq !== undefined && beforeSeq <= page.nextBeforeSeq)) break
      beforeSeq = page.nextBeforeSeq
      await setImmediate()
    }
    results = [...results, ...matches].sort((left, right) => right.timestampMs - left.timestampMs).slice(0, limit)
    await setImmediate()
  }
  return results
}
