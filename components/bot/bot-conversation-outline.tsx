'use client'

import { Activity, AudioLines, CircleHelp, File, MessageSquare, Phone } from 'lucide-react'
import { useMemo, useState } from 'react'
import { buildBotOutline, type BotOutlineItem } from '@/lib/bot-outline'
import type { BotTranscriptEntry } from '@/lib/bot-transcript'
import { useLocale, useT } from '@/lib/i18n/client'

const outlineIcons = { user: MessageSquare, reply: MessageSquare, attachment: File, activity: Activity, question: CircleHelp, meeting: AudioLines, call: Phone }

function timestampIsValid(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= 8.64e15
}

export function BotConversationOutline({ transcript, onSelect }: {
  transcript: readonly BotTranscriptEntry[]
  onSelect: (entryId: string) => void
}) {
  const t = useT()
  const locale = useLocale()
  const [limit, setLimit] = useState(60)
  const [selected, setSelected] = useState<string>()
  const items = useMemo(() => buildBotOutline(transcript), [transcript])
  const { day, time } = useMemo(() => ({
    day: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }),
    time: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }),
  }), [locale])
  const groups: { date: string; entries: BotOutlineItem[] }[] = []
  for (const item of items.slice(-limit)) {
    const date = timestampIsValid(item.timestampMs) ? day.format(item.timestampMs) : ''
    const previous = groups.at(-1)
    if (previous?.date === date) previous.entries.push(item)
    else groups.push({ date, entries: [item] })
  }

  const labels = {
    user: t('你'),
    reply: t('Bot 回复'),
    attachment: t('附件'),
    activity: t('活动'),
    question: t('提问'),
    meeting: t('会议'),
    call: t('语音通话'),
  }

  return (
    <nav aria-label={t('会话大纲')} className="space-y-3">
      {items.length > limit ? (
        <button className="bot-library-expand mb-1" type="button" onClick={() => setLimit(current => current + 60)}>
          {t('显示更早的记录')}
        </button>
      ) : null}
      {!items.length ? <p className="px-2 py-6 text-center text-sm text-[var(--app-muted)]">{t('暂无可定位的会话记录。')}</p> : null}
      {groups.map(({ date, entries }) => (
        <section key={entries[0]!.id}>
          {date ? <h3 className="px-2 py-1.5 text-xs font-semibold text-[var(--app-muted)]">{date}</h3> : null}
          <ul>
            {entries.map(item => {
              const Icon = outlineIcons[item.kind]
              return <li key={item.id}>
                <button
                  aria-current={selected === item.id ? 'location' : undefined}
                  className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-[var(--app-hover)] aria-[current=location]:bg-[var(--app-hover)]"
                  onClick={() => {
                    setSelected(item.id)
                    onSelect(item.id)
                  }}
                  type="button"
                >
                  <Icon aria-hidden size={15} className="mt-0.5 shrink-0 text-[var(--app-muted)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-[var(--app-muted)]">{item.author ?? labels[item.kind]}</span>
                    {item.text ? <span className="mt-0.5 line-clamp-2 break-words text-sm text-[var(--app-foreground)]">{item.text}</span> : null}
                  </span>
                  {timestampIsValid(item.timestampMs) ? <span className="shrink-0 text-xs tabular-nums text-[var(--app-muted)]">{time.format(item.timestampMs)}</span> : null}
                </button>
              </li>
            })}
          </ul>
        </section>
      ))}
    </nav>
  )
}
