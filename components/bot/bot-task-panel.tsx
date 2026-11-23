'use client'

import { ArrowLeft, Clock3, Cloud, Sparkles, Terminal, Users } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { BotTask, BotTaskDetails, BotTaskSnapshot } from '@/lib/bot-task-history'
import { useLocale, useT } from '@/lib/i18n/client'

const taskIcons = { subagent: Users, command: Terminal, 'cloud-agent': Cloud, routine: Clock3, proactive: Sparkles }
const kindLabels = { subagent: '子代理', command: '后台命令', 'cloud-agent': '云端任务', routine: '计划任务', proactive: '主动任务' }
const statusLabels = { queued: '已排队', running: '运行中', completed: '已完成', failed: '失败', cancelled: '已取消', skipped: '已跳过' }
const triggerLabels = { schedule: '定时触发', manual: '手动触发', event: '事件触发' }

function active(task: BotTask) {
  return task.status === 'running' || task.status === 'queued'
}

export function BotTaskPanel({ botId, revision }: { botId: string; revision: number }) {
  const t = useT()
  const locale = useLocale()
  const url = '/api/bots/' + encodeURIComponent(botId) + '/tasks'
  const [snapshot, setSnapshot] = useState<BotTaskSnapshot | null>(null)
  const [error, setError] = useState(false)
  const [limit, setLimit] = useState(20)
  const [activeOnly, setActiveOnly] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [details, setDetails] = useState<BotTaskDetails | null>(null)
  const [stepsError, setStepsError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const task = snapshot?.tasks.find(task => task.id === selected)
  const subagentId = task?.subagentId
  const steps = details?.steps
  const rows = snapshot?.tasks.filter(task => !activeOnly || active(task))
  const dateTime = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }), [locale])

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error('Task history unavailable')
        const next = await response.json() as BotTaskSnapshot
        if (!controller.signal.aborted) {
          setSnapshot(next)
          setError(false)
        }
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
    }, 200)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [url, revision, refresh])

  useEffect(() => {
    const update = () => {
      if (!document.hidden) setRefresh(current => current + 1)
    }
    const timer = window.setInterval(update, 15_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  useEffect(() => {
    if (!subagentId) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(url + '?' + new URLSearchParams({ subagent: subagentId }), { signal: controller.signal })
        if (!response.ok) throw new Error('Task steps unavailable')
        const body = await response.json() as BotTaskDetails
        if (!controller.signal.aborted) {
          setDetails(body)
          setStepsError(false)
        }
      } catch {
        if (!controller.signal.aborted) setStepsError(true)
      }
    }, 200)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [url, subagentId, revision, refresh])

  if (task) {
    return <section aria-label={t('任务详情')}>
      <button type="button" className="mb-4 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-[var(--app-hover)]" onClick={() => setSelected(null)}>
        <ArrowLeft size={15} aria-hidden />{t('返回任务列表')}
      </button>
      <div className="space-y-3 rounded-xl border border-[var(--app-border)] px-3 py-3">
        <h3 className="break-words text-sm font-semibold">{task.title ?? t(kindLabels[task.kind])}</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-xs">
          <dt className="text-[var(--app-muted)]">{t('状态')}</dt><dd>{t(statusLabels[task.status])}</dd>
          {task.startedAtMs && task.status !== 'queued' ? <><dt className="text-[var(--app-muted)]">{t('开始时间')}</dt><dd>{dateTime.format(task.startedAtMs)}</dd></> : null}
          {task.finishedAtMs ? <><dt className="text-[var(--app-muted)]">{t('结束时间')}</dt><dd>{dateTime.format(task.finishedAtMs)}</dd></> : null}
          {task.trigger ? <><dt className="text-[var(--app-muted)]">{t('触发方式')}</dt><dd>{t(triggerLabels[task.trigger])}</dd></> : null}
          {task.messageCount ? <><dt className="text-[var(--app-muted)]">{t('发送的消息')}</dt><dd>{task.messageCount}</dd></> : null}
        </dl>
      </div>
      {subagentId ? <section aria-label={t('执行步骤')} className="mt-4">
        <h4 className="mb-2 text-sm font-semibold">{t('执行步骤')}</h4>
        {stepsError ? <p role="status" className="mb-2 text-xs text-[var(--app-muted)]">{t('执行步骤暂不可用。')}</p> : null}
        {!stepsError && !steps ? <p role="status" className="text-xs text-[var(--app-muted)]">{t('正在加载任务…')}</p> : null}
        {steps?.length ? <ol className="divide-y divide-[var(--app-border)] rounded-xl border border-[var(--app-border)]">
          {steps.map((step, index) => <li key={step.name + ':' + index} className="flex justify-between gap-3 px-3 py-2 text-xs">
            <span className="break-all">{step.name}</span>
            <span className="shrink-0 text-[var(--app-muted)]">{t(statusLabels[step.status])}</span>
          </li>)}
        </ol> : steps && !stepsError ? <p className="text-xs text-[var(--app-muted)]">{t('暂无可显示的执行步骤。')}</p> : null}
      </section> : null}
      {details?.result ? <section aria-label={t('子代理结果')} className="mt-4">
        <h4 className="mb-2 text-sm font-semibold">{t('子代理结果')}</h4>
        <p className="whitespace-pre-wrap break-words rounded-xl border border-[var(--app-border)] px-3 py-2 text-sm">{details.result}</p>
      </section> : null}
    </section>
  }

  return <section aria-label={t('后台任务')}>
    <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('任务筛选')}>
      {([false, true] as const).map(filter => (
        <button
          type="button"
          key={String(filter)}
          aria-pressed={activeOnly === filter}
          className="rounded-full border border-[var(--app-border)] px-2.5 py-1 text-xs hover:bg-[var(--app-hover)] aria-pressed:bg-[var(--app-active)]"
          onClick={() => { setActiveOnly(filter); setLimit(20) }}
        >
          {filter ? t('进行中') : t('全部')}
        </button>
      ))}
    </div>
    {error || snapshot?.unavailable.length ? <p role="status" className="mb-3 text-xs text-[var(--app-muted)]">
      {error ? t('任务记录暂不可用。') : t('部分任务记录暂不可用。')}
      <button type="button" className="ms-2 underline" onClick={() => setRefresh(current => current + 1)}>{t('重试')}</button>
    </p> : null}
    {!snapshot && !error ? <p role="status" className="text-sm text-[var(--app-muted)]">{t('正在加载任务…')}</p> : null}
    {rows?.length ? <ul className="divide-y divide-[var(--app-border)] rounded-xl border border-[var(--app-border)]">
      {rows.slice(0, limit).map(task => {
        const Icon = taskIcons[task.kind]
        const timestamp = task.startedAtMs ?? task.finishedAtMs
        return <li key={task.id}>
          <button
            type="button"
            className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-start hover:bg-[var(--app-hover)]"
            onClick={() => {
              setDetails(null)
              setStepsError(false)
              setSelected(task.id)
            }}
          >
            <Icon aria-hidden size={16} className="mt-0.5 shrink-0 text-[var(--app-muted)]" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{task.title ?? t(kindLabels[task.kind])}</span>
              <span className="block text-xs text-[var(--app-muted)]">{t(statusLabels[task.status])}</span>
            </span>
            {timestamp ? <time className="max-w-[8rem] shrink-0 text-end text-xs text-[var(--app-muted)]" dateTime={new Date(timestamp).toISOString()}>{dateTime.format(timestamp)}</time> : null}
          </button>
        </li>
      })}
    </ul> : rows && !error && !snapshot?.unavailable.length ? <p className="py-3 text-sm text-[var(--app-muted)]">
      {activeOnly ? t('暂无进行中的任务。') : t('暂无后台任务记录。')}
    </p> : null}
    {rows && rows.length > limit ? <button type="button" className="bot-library-expand mt-3" onClick={() => setLimit(current => current + 20)}>{t('显示更早的记录')}</button> : null}
  </section>
}
