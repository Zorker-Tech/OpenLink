'use client'

import { Archive } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useLocale, useT } from '@/lib/i18n/client'
import { parseBotSnapshotResult, type BotSnapshot, type BotSnapshotMutation, type BotSnapshotResult } from '@/services/work-host/source/shared/bot-snapshots'

export function BotSnapshotControls({ botId, busy, onMutation }: {
  botId: string
  busy: boolean
  onMutation: (snapshot: BotSnapshotMutation) => Promise<BotSnapshotResult | null>
}) {
  const t = useT()
  const locale = useLocale()
  const url = `/api/bots/${encodeURIComponent(botId)}/computer`
  const [open, setOpen] = useState(false)
  const [snapshots, setSnapshots] = useState<BotSnapshot[] | null>(null)
  const [error, setError] = useState<BotSnapshotResult['status'] | null>(null)
  const [pending, setPending] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const inFlight = useRef(false)

  useEffect(() => {
    if (!open || pending) return
    const controller = new AbortController()
    void fetch(url, { signal: controller.signal }).then(async response => {
      const result = parseBotSnapshotResult(await response.json())
      if (controller.signal.aborted) return
      if (result.status === 'ok') { setSnapshots(result.snapshots); setError(null) }
      else setError(result.status)
    }).catch(() => { if (!controller.signal.aborted) setError('unavailable') })
    return () => controller.abort()
  }, [open, pending, refresh, url])

  async function mutate(input: BotSnapshotMutation | { action: 'delete'; id: string }) {
    if (busy || inFlight.current) return
    const confirmation = input.action === 'restore' ? t('回滚到这个版本？系统会先保存当前数据，并重新连接 Bot。')
      : input.action === 'delete' ? t('永久删除这个快照？') : t('创建快照时，Bot 会暂时断开并重新连接。继续吗？')
    if (!window.confirm(confirmation)) return
    inFlight.current = true
    setPending(true)
    setError(null)
    try {
      let result: BotSnapshotResult | null
      if (input.action === 'delete') {
        const response = await fetch(`${url}?action=snapshot`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
        result = parseBotSnapshotResult(await response.json())
      } else result = await onMutation(input)
      if (result?.status === 'ok') { setSnapshots(result.snapshots); setError(null) }
      else if (result) setError(result.status)
    } catch {
      setError('unavailable')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  const title = t('Bot 数据快照')
  const disabled = busy || pending
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  return <details className="relative z-20 shrink-0" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary aria-label={title} title={title} className="zbd-window-action list-none cursor-pointer [&::-webkit-details-marker]:hidden"><Archive className="size-3.5" aria-hidden /></summary>
    {open ? <section aria-label={title} aria-busy={disabled} className="absolute right-0 top-full mt-2 w-[min(320px,calc(100vw-48px))] space-y-2 rounded-xl border border-[var(--app-control-border)] bg-[var(--app-background)] p-3 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <Button size="sm" type="button" disabled={disabled || !snapshots} onClick={() => { void mutate({ action: 'create' }) }}>{t('创建快照')}</Button>
      </div>
      <p className="text-xs text-[var(--app-muted)]">{t('保存 Pi 会话、私有产物和 Bot 私有工作目录。')}</p>
      {snapshots?.length ? <ul className="max-h-56 divide-y divide-[var(--app-border)] overflow-y-auto">
        {snapshots.map(snapshot => <li className="space-y-1 py-2" key={snapshot.id}>
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <time dateTime={new Date(snapshot.createdAt).toISOString()}>{format.format(snapshot.createdAt)}</time>
            <span className="text-[var(--app-muted)]">{number.format(snapshot.bytes / 1024 / 1024)} MiB</span>
          </div>
          {snapshot.beforeRestore ? <p className="text-xs text-[var(--app-muted)]">{t('回滚前自动保存')}</p> : null}
          <div className="flex flex-wrap gap-1">
            <Button size="sm" type="button" variant="outline" disabled={disabled} onClick={() => { void mutate({ action: 'restore', id: snapshot.id }) }}>{t('回滚')}</Button>
            <Button size="sm" type="button" variant="ghost" disabled={disabled} onClick={() => { void mutate({ action: 'delete', id: snapshot.id }) }}>{t('删除快照')}</Button>
          </div>
        </li>)}
      </ul> : snapshots ? <p className="text-xs text-[var(--app-muted)]">{t('还没有快照')}</p> : !error ? <p className="text-xs text-[var(--app-muted)]" role="status">{t('正在读取快照…')}</p> : null}
      {error ? <div className="flex items-center gap-1">
        <p className="text-xs text-[var(--app-danger)]" role="alert">{error === 'limit' ? t('超出快照大小或数量限制。') : t('暂时无法读取或更新快照。')}</p>
        <Button size="sm" type="button" variant="ghost" disabled={disabled} onClick={() => { setError(null); setRefresh(value => value + 1) }}>{t('重试')}</Button>
      </div> : null}
    </section> : null}
  </details>
}
