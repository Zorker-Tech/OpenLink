'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'
import type { BotAttachmentUpload } from '@/lib/bot-attachments'
import { SLATE_TEACH_MAX_DURATION_MS } from '@/services/work-host/source/shared/agents/teach-recording'

type Frame = { elapsed: number; url: string }
type Recording = {
  source: HTMLCanvasElement
  stream: MediaStream
  recorder: MediaRecorder
  startedAt: number
  parts: Blob[]
  bytes: number
  frames: Frame[]
  sampleInterval: number
  timer?: number
}
type Clip = { url: string; frames: Frame[]; extension: 'mp4' | 'webm' }

const formats = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4']
const MAX_VIDEO_BYTES = 50 * 1024 * 1024

function timeLabel(ms: number) {
  const seconds = Math.floor(ms / 1_000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function sample(recording: Recording, force = false) {
  const elapsed = Date.now() - recording.startedAt
  const last = recording.frames.at(-1)
  if (last && elapsed - last.elapsed < (force ? 300 : recording.sampleInterval)) return
  const { source } = recording
  if (!source.width || !source.height) return
  const image = document.createElement('canvas')
  const scale = Math.min(1, 960 / source.width, 540 / source.height)
  image.width = Math.max(1, Math.round(source.width * scale))
  image.height = Math.max(1, Math.round(source.height * scale))
  const context = image.getContext('2d')
  if (!context) return
  context.drawImage(source, 0, 0, image.width, image.height)
  if (recording.frames.length >= 12) {
    recording.frames = recording.frames.filter((_frame, index) => index % 2 === 0)
    recording.sampleInterval *= 2
  }
  recording.frames.push({ elapsed, url: image.toDataURL('image/jpeg', 0.76) })
}

function end(recording: Recording) {
  window.clearInterval(recording.timer)
  if (recording.recorder.state !== 'inactive') recording.recorder.stop()
  else recording.stream.getTracks().forEach(track => track.stop())
}

async function storyboards(frames: Frame[]): Promise<BotAttachmentUpload[]> {
  const boards: BotAttachmentUpload[] = []
  for (let index = 0; index < frames.length; index += 3) {
    const images = await Promise.all(frames.slice(index, index + 3).map(async frame => {
      const image = new Image()
      image.src = frame.url
      await image.decode()
      return { ...frame, image }
    }))
    const board = document.createElement('canvas')
    board.width = Math.max(180, ...images.map(({ image }) => image.width))
    board.height = images.reduce((height, { image }) => height + image.height + 28, 0)
    const context = board.getContext('2d')
    if (!context) throw new Error('Could not prepare demonstration images')
    context.fillStyle = '#151515'
    context.fillRect(0, 0, board.width, board.height)
    context.fillStyle = '#ffffff'
    context.font = '16px sans-serif'
    let offset = 0
    images.forEach(({ elapsed, image }, indexInBoard) => {
      context.fillText(`${index + indexInBoard + 1} · ${timeLabel(elapsed)}`, 8, offset + 20)
      context.drawImage(image, 0, offset + 28)
      offset += image.height + 28
    })
    boards.push({ filename: `demonstration-${boards.length + 1}.jpg`, contentBase64: board.toDataURL('image/jpeg', 0.8).split(',')[1]! })
  }
  return boards
}

export function BotTeaching({ botId, canvas }: { botId: string; canvas: HTMLCanvasElement | null }) {
  const t = useT()
  const active = useRef<Recording | null>(null)
  const submission = useRef<{ goal: string; nonce: string } | null>(null)
  const pending = useRef(false)
  const [open, setOpen] = useState(false)
  const [elapsed, setElapsed] = useState<number | null>(null)
  const [clip, setClip] = useState<Clip | null>(null)
  const [goal, setGoal] = useState('')
  const [status, setStatus] = useState<'idle' | 'sending' | 'queued' | 'error'>('idle')

  useEffect(() => () => {
    const recording = active.current
    active.current = null
    if (recording) end(recording)
  }, [])

  useEffect(() => {
    const recording = active.current
    if (recording && recording.source !== canvas) end(recording)
  }, [canvas])

  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url) }, [clip])

  function start() {
    if (!canvas || active.current || !canvas.width || !canvas.height) return
    let stream: MediaStream | undefined
    try {
      if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') throw new Error('Desktop recording unavailable')
      const mimeType = formats.find(format => MediaRecorder.isTypeSupported(format))
      if (!mimeType) throw new Error('Desktop recording format unavailable')
      stream = canvas.captureStream(12)
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 550_000 })
      const recording: Recording = { source: canvas, stream, recorder, startedAt: Date.now(), parts: [], bytes: 0, frames: [], sampleInterval: 1_800 }
      sample(recording, true)
      recorder.ondataavailable = event => {
        if (!event.data.size || active.current !== recording) return
        if (recording.bytes + event.data.size <= MAX_VIDEO_BYTES) {
          recording.parts.push(event.data)
          recording.bytes += event.data.size
        } else end(recording)
      }
      recorder.onerror = () => end(recording)
      recorder.onstop = () => {
        window.clearInterval(recording.timer)
        recording.stream.getTracks().forEach(track => track.stop())
        if (active.current !== recording) return
        active.current = null
        setElapsed(null)
        setOpen(true)
        if (!recording.parts.length || !recording.frames.length) { setStatus('error'); return }
        const url = URL.createObjectURL(new Blob(recording.parts, { type: mimeType.split(';')[0] }))
        setClip({ url, frames: recording.frames, extension: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm' })
      }
      recorder.start(1_000)
      active.current = recording
      recording.timer = window.setInterval(() => {
        const time = Date.now() - recording.startedAt
        setElapsed(time)
        try { sample(recording) } catch { end(recording) }
        if (time >= SLATE_TEACH_MAX_DURATION_MS) end(recording)
      }, 500)
      setClip(null)
      submission.current = null
      setStatus('idle')
      setElapsed(0)
      setOpen(false)
    } catch {
      stream?.getTracks().forEach(track => track.stop())
      setStatus('error')
    }
  }

  function stop() {
    const recording = active.current
    if (!recording) return
    try { sample(recording, true) } catch { setStatus('error') }
    end(recording)
  }

  async function generate() {
    const message = goal.trim()
    if (!clip || !message || pending.current || status === 'queued') return
    pending.current = true
    setStatus('sending')
    try {
      const attachmentUploads = await storyboards(clip.frames)
      if (submission.current?.goal !== message) {
        const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
        submission.current = { goal: message, nonce }
      }
      const response = await fetch(`/api/bots/${encodeURIComponent(botId)}/prompt`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, attachmentUploads, clientNonce: submission.current.nonce, acceptOnly: true, teachWorkflow: true }),
      })
      const result = await response.json() as { accepted?: boolean }
      if (!response.ok || result.accepted !== true) throw new Error('The demonstration could not be submitted')
      setStatus('queued')
    } catch {
      setStatus('error')
    } finally {
      pending.current = false
    }
  }

  return <div className="relative z-10 shrink-0">
    {elapsed !== null ? <Button size="sm" variant="outline" type="button" onClick={stop}>
      <span aria-hidden className="size-2 rounded-full bg-[var(--app-danger)]" />{t('停止教学录制')} <time>{timeLabel(elapsed)}</time>
    </Button> : <Button size="sm" variant="ghost" type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{t('教学录制')}</Button>}
    {open && elapsed === null ? <section aria-label={t('教学录制')} className="absolute left-0 top-full mt-2 w-[min(320px,calc(100vw-48px))] space-y-2 rounded-xl border border-[var(--app-control-border)] bg-[var(--app-background)] p-3 shadow-xl">
      {clip ? <>
        <video className="max-h-48 w-full rounded-md bg-black" src={clip.url} controls playsInline aria-label={t('回放教学录制')} />
        <label className="block space-y-1 text-xs">{t('希望 Bot 学会什么？')}
          <textarea className="w-full rounded-lg border border-[var(--app-control-border)] bg-[var(--app-surface)] px-2 py-1.5" value={goal} maxLength={1500} rows={3} disabled={status === 'sending' || status === 'queued'} onChange={event => setGoal(event.target.value)} />
        </label>
        <p className="text-xs text-[var(--app-muted)]">{t('生成时将发送录制中的关键画面。请先回放并检查敏感内容。')}</p>
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" type="button" disabled={!goal.trim() || status === 'sending' || status === 'queued'} onClick={() => void generate()}>{t('生成工作流')}</Button>
          <a className="p-1.5 text-xs underline" href={clip.url} download={`desktop-demonstration.${clip.extension}`}>{t('下载录制')}</a>
          <Button size="sm" variant="ghost" type="button" disabled={status === 'sending'} onClick={() => { setClip(null); setStatus('idle'); setGoal('') }}>{t('丢弃录制')}</Button>
        </div>
      </> : <>
        <p className="text-xs text-[var(--app-muted)]">{t('录制当前 Bot 的桌面画面，以便回放并提取操作步骤。')}</p>
        <Button size="sm" type="button" disabled={!canvas} onClick={start}>{t('开始教学录制')}</Button>
      </>}
      {status === 'queued' ? <p role="status" className="text-xs text-[var(--app-muted)]">{t('教学任务已排队，请查看聊天。')}</p> : null}
      {status === 'sending' ? <p role="status" className="text-xs text-[var(--app-muted)]">{t('正在发送教学画面…')}</p> : null}
      {status === 'error' ? <p role="alert" className="text-xs text-[var(--app-danger)]">{t('教学录制或提交失败。请重试。')}</p> : null}
    </section> : null}
  </div>
}
