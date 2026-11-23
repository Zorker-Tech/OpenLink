'use client'

import { File, MessageSquare } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { BotHistoryHit } from '../../services/work-host/source/host/bot/bot-history-search.ts'
import { useT } from '@/lib/i18n/client'

type Result = Omit<BotHistoryHit, 'agentId'> & { botId: string }
type SearchState = { key: string; hits?: Result[] }

export function BotHistoryResults({ workspace, query, names, onSelect }: {
  workspace: string
  query: string
  names: ReadonlyMap<string, string>
  onSelect: (botId: string, entryId: string) => void
}) {
  const t = useT()
  const [result, setResult] = useState<SearchState | null>(null)
  const searchTerm = query.trim()
  const key = new URLSearchParams({ workspace, q: searchTerm }).toString()
  const current = result?.key === key ? result : null

  useEffect(() => {
    if (!searchTerm) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/bots/search?' + key, { signal: controller.signal })
        if (!response.ok) throw new Error('Could not search Bot history')
        const body = await response.json() as { hits?: Result[] }
        if (!controller.signal.aborted) setResult({ key, hits: body.hits ?? [] })
      } catch {
        if (!controller.signal.aborted) setResult({ key })
      }
    }, 250)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [key, searchTerm])

  if (!searchTerm) return null
  const entries = current?.hits?.filter(hit => names.has(hit.botId))
  return <section aria-label={t('消息和附件')} className="border-t border-[var(--app-border)] pt-2">
    <h3 className="px-3 py-1 text-xs font-semibold text-[var(--app-muted)]">{t('消息和附件')}</h3>
    {entries?.map(hit => {
      const Icon = hit.kind === 'attachment' ? File : MessageSquare
      return <button
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-[var(--app-hover)]"
        key={hit.botId + ':' + hit.entryId}
        type="button"
        onClick={() => onSelect(hit.botId, hit.entryId)}
      >
        <Icon size={18} className="shrink-0 text-[var(--app-muted)]" aria-label={hit.kind === 'attachment' ? t('附件') : t('消息')} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium text-[var(--app-muted)]">{names.get(hit.botId)}</span>
          <span className="line-clamp-2 text-sm text-[var(--app-foreground)]">{hit.snippet}</span>
        </span>
      </button>
    })}
    {!entries?.length ? <p role="status" className="px-3 py-3 text-sm text-[var(--app-muted)]">
      {!current ? t('正在搜索历史…') : !entries ? t('暂时无法搜索历史。') : t('没有匹配的消息或附件。')}
    </p> : null}
  </section>
}
