'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'
import { BOT_MEMORY_IMPORT_MAX_BYTES, parseMemoryImport } from '@/services/work-host/source/shared/bot-memory-import'

const EXPORT_PROMPT = 'List enduring facts you remember about me, including preferences, background, and how I like to work. Include only facts I have shared and exclude passwords, keys, codes, and payment details. Return a JSON array of strings with one fact per item, each under 500 characters.'

export function BotMemoryImport({ botId, onImported }: { botId: string; onImported: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [source, setSource] = useState('')
  const [preview, setPreview] = useState<{ facts: string[]; skipped: number } | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [result, setResult] = useState<{ added: number; duplicates: number } | null>(null)
  const [error, setError] = useState<'limit' | 'invalid' | 'failed' | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const revision = useRef(0)

  function updateSource(text: string) {
    revision.current += 1
    setSource(text)
    setResult(null)
    setPreview(null)
    setError(null)
  }

  async function loadFile(file: File) {
    const version = ++revision.current
    if (file.size > BOT_MEMORY_IMPORT_MAX_BYTES) { setError('limit'); return }
    try {
      const text = await file.text()
      if (version === revision.current) updateSource(text)
    } catch {
      if (version === revision.current) setError('failed')
    }
  }

  function makePreview() {
    setResult(null)
    const next = parseMemoryImport(source)
    if (next.status !== 'ok') { setError(next.status); return }
    setError(null)
    setPreview(next)
    setSelected(new Set(next.facts.map((_fact, index) => index)))
  }

  async function save() {
    if (!preview || !selected.size || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/bots/${encodeURIComponent(botId)}/memories`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facts: preview.facts.filter((_fact, position) => selected.has(position)) }),
      })
      const payload: unknown = await response.json()
      if (!response.ok || !payload || typeof payload !== 'object' || !('added' in payload) || !('duplicates' in payload) ||
          typeof payload.added !== 'number' || typeof payload.duplicates !== 'number') throw new Error('Memory import failed')
      setResult({ added: payload.added, duplicates: payload.duplicates })
      setSource('')
      setPreview(null)
      onImported()
    } catch {
      setError('failed')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return <details className="mb-2 rounded-lg border border-[var(--app-control-border)]" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer px-2.5 py-2 text-sm font-medium">{t('导入 Bot 记忆')}</summary>
    {open ? <div className="space-y-2 px-2.5 pb-2.5">
      {preview ? <>
        <p className="text-xs text-[var(--app-muted)]">{t('选中的条目会保存为长期记忆。')}</p>
        <ul className="max-h-64 space-y-2 overflow-y-auto">
          {preview.facts.map((fact, index) => <li key={fact}>
            <label className="flex items-start gap-2 break-words text-xs">
              <input className="mt-0.5 shrink-0" type="checkbox" disabled={busy} checked={selected.has(index)} onChange={event => {
                const checked = event.currentTarget.checked
                setSelected(current => {
                  const next = new Set(current)
                  if (checked) next.add(index)
                  else next.delete(index)
                  return next
                })
              }} />
              <span className="min-w-0">{fact}</span>
            </label>
          </li>)}
        </ul>
        {preview.skipped ? <p className="text-xs text-[var(--app-muted)]">{t('已跳过 {count} 条无效或重复的内容。', { count: preview.skipped })}</p> : null}
        <div className="flex flex-wrap gap-1">
          <Button size="sm" type="button" disabled={busy || !selected.size} onClick={() => { void save() }}>{t('保存所选记忆')}</Button>
          <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={() => { setPreview(null); setError(null) }}>{t('返回')}</Button>
        </div>
      </> : result ? <>
        <p className="text-xs text-[var(--app-muted)]" role="status">{t('已导入 {added} 条记忆，跳过 {duplicates} 条已有记忆。', result)}</p>
        <Button size="sm" type="button" variant="ghost" onClick={() => setResult(null)}>{t('继续导入')}</Button>
      </> : <>
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">{t('查看导出提示词')}</summary>
          <textarea className="mt-1 w-full rounded-md border border-[var(--app-control-border)] bg-[var(--app-background)] p-2" aria-label={t('导出提示词')} readOnly rows={4} value={EXPORT_PROMPT} onFocus={event => event.target.select()} />
        </details>
        <label className="block space-y-1 text-xs">{t('粘贴记忆内容')}
          <textarea className="w-full rounded-md border border-[var(--app-control-border)] bg-[var(--app-background)] p-2" rows={5} maxLength={BOT_MEMORY_IMPORT_MAX_BYTES} value={source} onChange={event => updateSource(event.target.value)} />
        </label>
        <label className="block space-y-1 text-xs">{t('选择文本、Markdown 或 JSON 文件')}
          <input className="block w-full text-xs" type="file" accept=".txt,.md,.json,text/plain,text/markdown,application/json" onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void loadFile(file)
          }} />
        </label>
        <Button size="sm" type="button" disabled={!source.trim()} onClick={makePreview}>{t('预览记忆')}</Button>
      </>}
      {error ? <p className="text-xs text-[var(--app-danger)]" role="alert">{error === 'limit' ? t('每次最多导入 60 条记忆，来源文本不超过 64 KiB。')
        : error === 'invalid' ? t('没有可导入的记忆。请使用每行一条的文本或 JSON 列表。') : t('暂时无法完成记忆导入，请重试。')}</p> : null}
    </div> : null}
  </details>
}
