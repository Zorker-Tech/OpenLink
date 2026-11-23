'use client'

import { AudioLines, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { BOT_ATTACHMENT_BYTES } from '@/lib/bot-attachments'
import { useT } from '@/lib/i18n/client'

type Part = { audio: Blob; durationMs: number }
type Draft = { id: string; parts: Part[]; extension: string }
type Capture = {
  context: AudioContext
  display?: MediaStream
  mic?: MediaStream
  recorder?: MediaRecorder
  timer?: ReturnType<typeof setTimeout>
  stopped: boolean
}

const partInterval = 90_000
const formats = [['audio/webm;codecs=opus', 'weba'], ['audio/mp4', 'm4a']] as const

function release(capture: Capture | null) {
  if (!capture) return
  clearTimeout(capture.timer)
  if (capture.recorder?.state === 'recording') {
    capture.recorder.onstop = null
    capture.recorder.stop()
  }
  for (const stream of [capture.display, capture.mic]) stream?.getTracks().forEach(track => track.stop())
  void capture.context.close().catch(() => undefined)
}

function encodePart(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(blob)
  })
}

export function BotMeetingRecorder({ botId, onSaved }: { botId: string; onSaved: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'permission' | 'recording' | 'review' | 'saving'>('idle')
  const [title, setTitle] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)
  const [uploadStarted, setUploadStarted] = useState(false)
  const [selected, setSelected] = useState(0)
  const [preview, setPreview] = useState('')
  const capture = useRef<Capture | null>(null)

  useEffect(() => () => {
    const current = capture.current
    capture.current = null
    release(current)
  }, [])

  useEffect(() => {
    const blob = draft?.parts[selected]?.audio
    if (!blob) return
    const url = URL.createObjectURL(blob)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [draft, selected])

  function stop() {
    const current = capture.current
    if (!current || current.stopped) return
    current.stopped = true
    clearTimeout(current.timer)
    if (current.recorder?.state === 'recording') current.recorder.stop()
  }

  async function start() {
    if (capture.current) return
    if (!window.isSecureContext || !navigator.mediaDevices?.getDisplayMedia || !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') {
      setError(t('请通过支持音频共享的浏览器使用 HTTPS 或 localhost。'))
      return
    }
    const format = formats.find(([mime]) => MediaRecorder.isTypeSupported(mime))
    if (!format) {
      setError(t('当前浏览器无法录音。'))
      return
    }
    setError('')
    setPhase('permission')
    const current: Capture = { context: new AudioContext(), stopped: false }
    capture.current = current
    const isCurrent = () => capture.current === current

    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      current.display = display
      if (!isCurrent()) return release(current)
      if (!display.getAudioTracks().length) throw new Error('audio-not-shared')
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
      current.mic = mic
      if (!isCurrent()) return release(current)
      if (!display.getAudioTracks().some(track => track.readyState === 'live')) throw new Error('audio-not-shared')

      const output = current.context.createMediaStreamDestination()
      for (const stream of [display, mic]) {
        const level = current.context.createGain()
        level.gain.value = 0.5
        current.context.createMediaStreamSource(stream).connect(level).connect(output)
      }
      await current.context.resume()
      if (!isCurrent()) return release(current)

      const recording: Draft = { id: crypto.randomUUID(), parts: [], extension: format[1] }
      const finish = () => {
        capture.current = null
        release(current)
        setDraft(recording.parts.length ? recording : null)
        setSelected(0)
        setPhase(recording.parts.length ? 'review' : 'idle')
      }
      const recordPart = () => {
        const recorder = new MediaRecorder(output.stream, { mimeType: format[0], audioBitsPerSecond: 48_000 })
        current.recorder = recorder
        const chunks: Blob[] = []
        const started = performance.now()
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
        recorder.onerror = () => {
          if (!isCurrent()) return
          finish()
          setError(t('录音已中断。'))
        }
        recorder.onstop = () => {
          if (!isCurrent()) return
          clearTimeout(current.timer)
          const audio = new Blob(chunks, { type: recorder.mimeType })
          if (audio.size > BOT_ATTACHMENT_BYTES) {
            finish()
            setError(t('录音已中断。'))
            return
          }
          if (audio.size) recording.parts.push({
            audio, durationMs: Math.max(1, Math.min(120_000, Math.round(performance.now() - started))),
          })
          if (current.stopped || recording.parts.length >= 40 || !audio.size) finish()
          else recordPart()
        }
        recorder.start()
        current.timer = setTimeout(() => {
          if (recorder.state === 'recording') recorder.stop()
        }, partInterval)
      }
      for (const track of [...display.getTracks(), ...mic.getTracks()]) track.onended = stop
      recordPart()
      setPhase('recording')
    } catch (failure) {
      if (!isCurrent()) return
      capture.current = null
      release(current)
      setPhase('idle')
      setError(t(failure instanceof Error && failure.message === 'audio-not-shared'
        ? '请在共享时选择包含音频的会议标签页或窗口。' : '无法开始会议录音。'))
    }
  }

  async function save() {
    if (!draft || phase !== 'review') return
    setPhase('saving')
    setUploadStarted(true)
    setError('')
    const send = async (payload: object) => {
      const response = await fetch('/api/bots/' + encodeURIComponent(botId) + '/meeting', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ meetingId: draft.id, ...payload }),
      })
      if (!response.ok) throw new Error('Meeting save failed')
    }
    try {
      for (let index = progress; index < draft.parts.length; index++) {
        const part = draft.parts[index]!
        await send({
          action: 'part', index, durationMs: part.durationMs,
          upload: { filename: t('会议录音第 {part} 段', { part: String(index + 1) }) + '.' + draft.extension, contentBase64: await encodePart(part.audio) },
        })
        setProgress(index + 1)
      }
      await send({ action: 'finish', title: title.trim() || t('会议录音'), total: draft.parts.length })
      setDraft(null)
      setTitle('')
      setProgress(0)
      setUploadStarted(false)
      setPhase('idle')
      setOpen(false)
      onSaved()
    } catch {
      setError(t('保存未完成。重试会继续保存剩余录音。'))
      setPhase('review')
    }
  }

  function changeOpen(next: boolean) {
    if (!next && (phase === 'recording' || phase === 'saving' || phase === 'review')) return
    if (!next) {
      const current = capture.current
      capture.current = null
      release(current)
      setPhase('idle')
      setError('')
    }
    setOpen(next)
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger type="button" aria-label={t('会议录音')} className="absolute start-3 top-4 z-20 grid size-9 place-items-center rounded-full border border-[var(--app-border)] bg-[var(--app-elevated)] hover:bg-[var(--app-hover)]">
        <AudioLines size={16} aria-hidden />
      </DialogTrigger>
      <DialogContent showCloseButton={phase === 'idle' || phase === 'permission'}>
        <DialogHeader>
          <DialogTitle>{t('会议录音')}</DialogTitle>
          <DialogDescription>{t('请先取得参会者同意。选择共享会议音频并启用麦克风，保存时才会上传音频进行转写。')}</DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-sm text-[var(--app-danger)]">{error}</p> : null}
        {phase === 'recording' ? <p role="status">{t('正在录制会议音频…')}</p> : null}
        {phase === 'permission' ? <p role="status">{t('正在等待音频共享权限…')}</p> : null}
        {phase === 'saving' && draft ? <p role="status">{t('正在保存录音 {saved}/{total}…', { saved: String(progress), total: String(draft.parts.length) })}</p> : null}
        {phase === 'review' && draft ? <>
          <label className="grid gap-1 text-sm">{t('会议名称')}<Input value={title} maxLength={100} onChange={event => setTitle(event.target.value)} /></label>
          {draft.parts.length > 1 ? <label className="grid gap-1">{t('试听分段')}<select value={selected} onChange={event => setSelected(Number(event.target.value))}>
            {draft.parts.map((_, index) => <option key={index} value={index}>{index + 1}</option>)}
          </select></label> : null}
          <audio key={preview} controls src={preview || undefined} aria-label={t('试听会议录音')} className="w-full" />
        </> : null}
        <div className="flex justify-end gap-2">
          {phase === 'idle' ? <Button type="button" onClick={() => { void start() }}>{t('共享音频并录制')}</Button> : null}
          {phase === 'recording' ? <Button type="button" variant="destructive" onClick={stop}><Square aria-hidden />{t('停止录音')}</Button> : null}
          {phase === 'review' ? <>
            <Button type="button" variant="ghost" onClick={() => {
              setDraft(null)
              setTitle('')
              setProgress(0)
              setUploadStarted(false)
              setPhase('idle')
              setError('')
              setOpen(false)
            }}>{t(uploadStarted ? '关闭（保留已上传分段）' : '丢弃录音')}</Button>
            <Button type="button" onClick={() => { void save() }}>{t('保存会议')}</Button>
          </> : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
