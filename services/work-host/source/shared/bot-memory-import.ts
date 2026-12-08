import { MEMORY_MAX_CONTENT_LENGTH, memoryDedupeKey, normalizeMemoryContent } from '../host/runner/slate-memory.ts'

export const BOT_MEMORY_IMPORT_MAX_BYTES = 64 * 1024
export const BOT_MEMORY_IMPORT_MAX_FACTS = 60
export const BOT_MEMORY_CONTEXT_CHARS = 5_000

type ParsedMemoryImport = { status: 'ok'; facts: string[]; skipped: number } | { status: 'invalid' | 'limit' }

function importableFact(value: unknown): string | null {
  if (typeof value !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return null
  const line = value.replace(/\s+/g, ' ').trim()
  return line && line.length <= MEMORY_MAX_CONTENT_LENGTH ? normalizeMemoryContent(line) : null
}

export function parseSelectedMemoryFacts(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > BOT_MEMORY_IMPORT_MAX_FACTS) return null
  const facts: string[] = []
  for (const row of value) {
    const fact = importableFact(row)
    if (!fact) return null
    facts.push(fact)
  }
  return facts
}

export function parseMemoryImport(source: string): ParsedMemoryImport {
  if (new TextEncoder().encode(source).byteLength > BOT_MEMORY_IMPORT_MAX_BYTES) return { status: 'limit' }
  const input = source.trim().replace(/^\uFEFF/, '').trim()
  if (!input) return { status: 'invalid' }
  const fenced = /^\x60{3}(?:json|markdown|md|text|txt)?\s*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(input)
  const content = fenced?.[1]?.trim() ?? input
  let rows: unknown[]
  if (/^[\[{]/.test(content)) {
    let parsed: unknown
    try { parsed = JSON.parse(content) } catch { return { status: 'invalid' } }
    const memoryList = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && 'memories' in parsed ? parsed.memories : null
    if (!Array.isArray(memoryList)) return { status: 'invalid' }
    rows = memoryList.map(row => row && typeof row === 'object' && 'content' in row ? row.content : row)
  } else {
    rows = content.split(/\r?\n/).map(row => row.trim())
      .filter(row => row && !/^#{1,6}(?:\s|$)|^[-*_]{3,}$/.test(row))
      .map(row => row.replace(/^(?:[-*+•]|\d+[.)])\s+(?:\(\d{4}-\d{2}-\d{2}\)\s+)?/, ''))
  }
  const seen = new Set<string>()
  const facts: string[] = []
  for (const row of rows) {
    const fact = importableFact(row)
    if (!fact) continue
    const key = memoryDedupeKey(fact)
    if (seen.has(key)) continue
    seen.add(key)
    facts.push(fact)
    if (facts.length > BOT_MEMORY_IMPORT_MAX_FACTS) return { status: 'limit' }
  }
  return facts.length ? { status: 'ok', facts, skipped: rows.length - facts.length } : { status: 'invalid' }
}
