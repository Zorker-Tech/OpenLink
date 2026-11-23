import type { TranscriptEntry } from '../types'
import { ClockIcon } from './icons'
import { SystemAgentPill } from './SystemAgentPill'

export type SystemEntryProps = {
  entry: Extract<TranscriptEntry, { kind: 'system' }>
  assetBase: string
  locale?: string | undefined
}

export function SystemEntry({ entry, assetBase, locale }: SystemEntryProps) {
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
