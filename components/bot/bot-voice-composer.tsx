'use client'

import { AppComposer, type AppComposerProps } from '@zorker/bot-demo/app'
import { Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BOT_ATTACHMENT_BYTES, BOT_ATTACHMENT_LIMIT } from '@/lib/bot-attachments'
import { useT } from '@/lib/i18n/client'

const recordFormats = [
  { mime: 'audio/webm;codecs=opus', extension: 'weba' },
  { mime: 'audio/mp4', extension: 'm4a' },
  { mime: 'audio/ogg;codecs=opus', extension: 'ogg' },
]

type Capture = {
  stream?: MediaStream
  recorder?: MediaRecorder
  timer?: ReturnType<typeof setInterval>
}
type Preview = { file: File; url: string }
type Phase = 'idle' | 'permission' | 'recording' | 'finishing' | 'preview'

function release(capture: Capture | null) {
  if (!capture) return
  clearInterval(capture.timer)
  if (capture.recorder) {
    capture.recorder.ondataavailable = null
    capture.recorder.onstop = null
    capture.recorder.onerror = null
    if (capture.recorder.state !== 'inactive') capture.recorder.stop()
  }
  capture.stream?.getTracks().forEach(track => track.stop())
}

function timeLabel(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function BotVoiceComposer(props: AppComposerProps) {
  const t = useT()
  const [phase, setPhase] = useState<Phase>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const captureRef = useRef<Capture | null>(null)
  const previewRef = useRef<Preview | null>(null)
  const canAttach = !props.disabled && !!props.attachments && props.attachments.names.length < BOT_ATTACHMENT_LIMIT

  useEffect(() => () => {
    const capture = captureRef.current
    captureRef.current = null
    release(capture)
    if (previewRef.current) URL.revokeObjectURL(previewRef.current.url)
    previewRef.current = null
  }, [])

  function discard() {
    const capture = captureRef.current
    captureRef.current = null
    release(capture)
    if (previewRef.current) URL.revokeObjectURL(previewRef.current.url)
    previewRef.current = null
    setPreview(null)
    setPhase('idle')
    setError('')
  }

  function stop() {
    const recorder = captureRef.current?.recorder
    if (recorder?.state !== 'recording') return
    setPhase('finishing')
    recorder.stop()
  }

  async function start() {
    if (!canAttach || captureRef.current || previewRef.current) return
    setError('')
    if (!window.isSecureContext) {
      setError(t('麦克风需要 HTTPS 或 localhost。'))
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError(t('当前浏览器无法录音。'))
      return
    }
    const format = recordFormats.find(candidate => MediaRecorder.isTypeSupported(candidate.mime))
    if (!format) {
      setError(t('当前浏览器无法录音。'))
      return
    }

    const capture: Capture = {}
    captureRef.current = capture
    setPhase('permission')
    setElapsed(0)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (captureRef.current !== capture) {
        stream.getTracks().forEach(track => track.stop())
        return
      }

      capture.stream = stream
      const recorder = new MediaRecorder(stream, { mimeType: format.mime, audioBitsPerSecond: 48_000 })
      capture.recorder = recorder
      const chunks: Blob[] = []
      let bytes = 0
      recorder.ondataavailable = event => {
        if (captureRef.current !== capture || !event.data.size) return
        bytes += event.data.size
        if (bytes <= BOT_ATTACHMENT_BYTES) chunks.push(event.data)
        if (bytes >= BOT_ATTACHMENT_BYTES - 65_536) stop()
      }
      recorder.onerror = () => {
        if (captureRef.current !== capture) return
        discard()
        setError(t('录音失败，请重试。'))
      }
      recorder.onstop = () => {
        if (captureRef.current !== capture) return
        captureRef.current = null
        release(capture)
        if (bytes > BOT_ATTACHMENT_BYTES || !bytes) {
          setPhase('idle')
          setError(t(bytes ? '录音超过 2 MiB。' : '未录到音频。'))
          return
        }
        const file = new File(chunks, t('语音消息') + '.' + format.extension, { type: recorder.mimeType })
        previewRef.current = { file, url: URL.createObjectURL(file) }
        setPreview(previewRef.current)
        setPhase('preview')
      }
      recorder.start(250)
      const startedAt = performance.now()
      capture.timer = setInterval(() => setElapsed(Math.floor((performance.now() - startedAt) / 1000)), 500)
      setPhase('recording')
    } catch (failure) {
      if (captureRef.current !== capture) return
      discard()
      setError(t(failure instanceof DOMException && failure.name === 'NotAllowedError' ? '未获得麦克风权限。' : '录音失败，请重试。'))
    }
  }

  function attach() {
    if (!canAttach || !previewRef.current) return
    props.attachments?.onAdd([previewRef.current.file])
    discard()
  }

  const panel = phase !== 'idle' ? (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2">
      {preview ? (
        <audio aria-label={t('试听语音消息')} className="min-w-0 max-w-full flex-1" src={preview.url} controls preload="metadata" />
      ) : (
        <div className="flex flex-1 items-center gap-2">
          {phase === 'recording' && <span className="size-2 shrink-0 rounded-full bg-[var(--app-danger)]" aria-hidden="true" />}
          <span role="status">{t(phase === 'permission' ? '等待麦克风权限…' : phase === 'finishing' ? '正在准备录音…' : '录音中')}</span>
          {phase === 'recording' && <time aria-hidden="true" className="tabular-nums">{timeLabel(elapsed)}</time>}
        </div>
      )}
      <Button type="button" variant="ghost" size="sm" onClick={discard}>{t('丢弃录音')}</Button>
      {phase === 'recording' && <Button type="button" size="sm" onClick={stop}><Square aria-hidden="true" />{t('停止录音')}</Button>}
      {phase === 'preview' && <Button type="button" size="sm" disabled={!canAttach} onClick={attach}>{t('添加到消息')}</Button>}
    </div>
  ) : error ? <span role="alert">{error}</span> : null

  return (
    <AppComposer
      {...props}
      status={panel || props.status}
      voiceControl={
        <button aria-label={t('录制语音消息')} className="zbd-composer-mic zbd-app-composer-mic" disabled={!canAttach || phase !== 'idle'} onClick={() => void start()} type="button">
          <Mic size={15} aria-hidden="true" />
        </button>
      }
    />
  )
}
