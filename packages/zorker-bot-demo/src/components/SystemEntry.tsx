import { useState } from 'react'
import type { TranscriptEntry } from '../types'
import { ClockIcon } from './icons'
import { SystemAgentPill } from './SystemAgentPill'

export type SystemEntryProps = {
  entry: Extract<TranscriptEntry, { kind: 'system' }>
  assetBase: string
  locale?: string | undefined
  onSummarizeMeeting?: ((meetingId: string) => Promise<void>) | undefined
}

export function SystemEntry({ entry, assetBase, locale, onSummarizeMeeting }: SystemEntryProps) {
  const [summary, setSummary] = useState<'idle' | 'waiting' | 'queued' | 'failed'>('idle')
  if (entry.event.type === 'meeting') {
    const { title, meetingId, durationMs, total } = entry.event
    const seconds = Math.floor(durationMs / 1_000)
    const duration = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
    const chinese = locale?.startsWith('zh')
    return <div className="zbd-system-line">
      <span>{title}</span>
      <span className="zbd-system-inline">{total}{chinese ? ' 段' : total === 1 ? ' part' : ' parts'} · {duration}</span>
      {onSummarizeMeeting ? <button type="button" className="zbd-meeting-summary" disabled={summary === 'waiting' || summary === 'queued'} onClick={() => {
        setSummary('waiting')
        void onSummarizeMeeting(meetingId).then(() => setSummary('queued'), () => setSummary('failed'))
      }}>
        {summary === 'waiting' ? (chinese ? '正在请求…' : 'Requesting…') :
          summary === 'queued' ? (chinese ? '纪要已排队' : 'Summary queued') :
            summary === 'failed' ? (chinese ? '重试生成纪要' : 'Retry summary') :
              chinese ? '生成纪要' : 'Summarize meeting'}
      </button> : null}
    </div>
  }
  if (entry.event.type === 'voice-call') {
    const elapsed = Math.floor(entry.event.durationMs / 1000)
    const duration = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0')
    const chinese = locale?.startsWith('zh')
    const label = entry.event.reason === 'connection-lost' ? (chinese ? '语音通话已断开' : 'Voice call disconnected') :
      entry.event.reason === 'timeout' ? (chinese ? '语音通话已超时' : 'Voice call timed out') :
        chinese ? '语音通话已结束' : 'Voice call ended'
    return <div className="zbd-system-line"><span>{label}</span><span className="zbd-system-inline">{duration}</span></div>
  }
  if (entry.event.type === 'renamed') {
    return <div className="zbd-system-line">Renamed to {entry.event.name}</div>
  }

  if (entry.event.type === 'received-context') {
    return (
      <div className="zbd-system-line">
        <span>Messages from</span>
        {entry.event.sources.map((source, index) => (
          <span className="zbd-system-inline" key={source.name}>
            {index > 0 ? <span>and</span> : null}
            <SystemAgentPill assetBase={assetBase} name={source.name} />
          </span>
        ))}
      </div>
    )
  }

  if (entry.event.type === 'created-routine') {
    return (
      <div className="zbd-system-line">
        <span>Created routine</span>
        <span className="zbd-system-routine">
          <ClockIcon size={15} />
          <span>{entry.event.name}</span>
        </span>
      </div>
    )
  }

  if (entry.event.type === 'routine-changed') {
    return (
      <div className="zbd-system-line">
        <span>{entry.event.action}</span>
        <span className="zbd-system-routine">
          <ClockIcon size={15} />
          <span>{entry.event.name}</span>
        </span>
      </div>
    )
  }

  if (entry.event.type === 'channel-changed') {
    return (
      <div className="zbd-system-line">
        {entry.event.action === 'connected' ? 'Connected to' : 'Disconnected from'} {entry.event.name}
      </div>
    )
  }

  return <div className="zbd-system-line">Memory updated</div>
}
