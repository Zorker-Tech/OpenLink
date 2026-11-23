'use client'

import { DesktopWorkbench } from '@/components/browser/desktop-workbench'
import { PaneResizeHandle, usePaneResize } from '@/components/bot/bot-pane-resize'
import { BotTeaching } from '@/components/bot/bot-teaching'
import { BotSnapshotControls } from '@/components/bot/bot-snapshot-controls'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'
import { parseBotSnapshotResult, type BotSnapshotMutation } from '@/services/work-host/source/shared/bot-snapshots'
import { RotateCw } from 'lucide-react'
import { useRef, useState } from 'react'

type BotWorkspaceViewProps = {
  botName: string
  botId: string
  avatarColor: string
  avatarShape: string
  theme: 'light' | 'dark'
  handoff?: { busy: boolean; onReturn: () => void }
  onClose: () => void
}

/**
 * The Bot computer owns the full right-hand surface. Its title doubles as the
 * only chrome; the running desktop itself is inset into a rounded canvas.
 */
export function BotWorkspaceView({
  botName,
  botId,
  avatarColor,
  avatarShape,
  theme,
  handoff,
  onClose,
}: BotWorkspaceViewProps) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const [restarting, setRestarting] = useState(false)
  const [restartError, setRestartError] = useState<'busy' | 'failed' | null>(null)
  const [desktopUrl, setDesktopUrl] = useState<string>()
  const restartInFlight = useRef(false)
  const t = useT()
  const pane = usePaneResize({
    defaultWidth: 560,
    minWidth: 380,
    maxWidth: 960,
    storageKey: 'openlink-bot-workspace-width',
  })

  async function replaceRuntime(snapshot?: BotSnapshotMutation) {
    if (restartInFlight.current || handoff) return null
    restartInFlight.current = true
    setRestarting(true)
    setRestartError(null)
    setDesktopUrl(undefined)
    try {
      const response = await fetch(`/api/bots/${encodeURIComponent(botId)}/computer?action=${snapshot ? 'snapshot' : 'restart'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot ?? {}), cache: 'no-store',
      })
      if (response.status === 409) { setRestartError('busy'); return null }
      const result = await response.json() as { desktopUrl?: string; snapshotResult?: unknown }
      if (!response.ok || typeof result.desktopUrl !== 'string') throw new Error('The Bot runtime could not restart')
      setDesktopUrl(result.desktopUrl)
      return snapshot ? parseBotSnapshotResult(result.snapshotResult) : null
    } catch {
      setRestartError('failed')
      return null
    } finally {
      restartInFlight.current = false
      setRestarting(false)
    }
  }

  return (
    <aside
      aria-label={`${botName} workspace`}
      className="zbd-side-pane zbd-app-computer-pane relative shrink-0"
      style={{ width: pane.width }}
    >
      <PaneResizeHandle
        maxWidth={960}
        minWidth={380}
        onNudge={pane.nudge}
        onPointerDown={pane.beginResize}
        resizing={pane.resizing}
        width={pane.width}
      />
      <div className="zbd-side-pane-inner">
        <header className="relative flex h-11 shrink-0 items-center gap-2 bg-[var(--app-background)] px-3">
          {handoff ? <Button size="sm" type="button" disabled={handoff.busy || !canvas} onClick={handoff.onReturn}>{t('交还给 Bot')}</Button>
            : <BotTeaching botId={botId} canvas={canvas} />}
          <h1 className="min-w-0 flex-1 truncate text-center text-[11px] font-semibold tracking-[-0.05px] text-[var(--app-foreground)]">
            {botName}&apos;s computer
          </h1>
          {!handoff ? <BotSnapshotControls botId={botId} busy={restarting} onMutation={replaceRuntime} /> : null}
          {!handoff ? <button aria-label={t('重启 Bot 运行环境')} title={t('重启 Bot 运行环境')} className="zbd-window-action shrink-0 disabled:opacity-50" type="button" disabled={restarting}
            onClick={() => { if (window.confirm(t('重启此 Bot 的运行环境？'))) void replaceRuntime() }}><RotateCw aria-hidden className={`size-3.5 ${restarting ? 'motion-safe:animate-spin' : ''}`} /></button> : null}
          <button
            aria-label="Close computer"
            className="zbd-window-action shrink-0 opacity-0 transition-opacity focus-visible:opacity-100 [@media(hover:hover)]:hover:opacity-100"
            onClick={onClose}
            type="button"
          >
            <span aria-hidden className="text-[16px] leading-none">×</span>
          </button>
        </header>
        {restartError ? <p role="alert" className="px-3 pb-2 text-xs text-[var(--app-danger)]">
          {restartError === 'busy' ? t('Bot 仍有任务在运行，请等任务结束后重试。') : t('重启失败，请重试。')}
        </p> : null}
        <div className="min-h-0 flex-1 px-3.5 pb-5">
          <div className="size-full overflow-hidden rounded-xl bg-[var(--app-active)]">
            {restarting ? <div role="status" className="grid size-full place-items-center text-xs text-[var(--app-muted)]">{t('正在重启 Bot 运行环境…')}</div> : <DesktopWorkbench
              botId={botId}
              loadingAvatar={{ color: avatarColor, shape: avatarShape, theme }}
              loadingLabel="Waking up..."
              onCanvasChange={setCanvas}
              initialDesktopUrl={desktopUrl}
            />}
          </div>
        </div>
      </div>
    </aside>
  )
}
