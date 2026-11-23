'use client'

import { Mic, MicOff, Phone, PhoneOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useT } from '@/lib/i18n/client'

type CallPhase = 'checking' | 'ready' | 'connecting' | 'connected'
type VoiceCall = {
  id: string
  controller: AbortController
  peer?: RTCPeerConnection
  microphone?: MediaStream
  channel?: RTCDataChannel
  connectTimer?: ReturnType<typeof setTimeout>
  disconnectTimer?: ReturnType<typeof setTimeout>
  requestSent: boolean
  connected: boolean
}

function closeMedia(call: VoiceCall) {
  call.controller.abort()
  clearTimeout(call.connectTimer)
  clearTimeout(call.disconnectTimer)
  if (call.peer) {
    call.peer.onconnectionstatechange = null
    call.peer.ontrack = null
    call.peer.close()
  }
  call.channel?.close()
  call.microphone?.getTracks().forEach(track => track.stop())
}

async function callRequest(url: string, payload: object, options?: RequestInit) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), ...options,
  })
  return await response.json() as { status?: string; answer?: string }
}

export function BotVoiceCall({ botId, name, onEnded }: { botId: string; name: string; onEnded: () => void }) {
  const t = useT()
  const url = '/api/bots/' + encodeURIComponent(botId) + '/voice-call'
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<CallPhase>('checking')
  const [configured, setConfigured] = useState(false)
  const [muted, setMuted] = useState(false)
  const [error, setError] = useState('')
  const callRef = useRef<VoiceCall | null>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const checkRef = useRef<AbortController | null>(null)

  useEffect(() => () => {
    checkRef.current?.abort()
    const call = callRef.current
    callRef.current = null
    if (!call) return
    closeMedia(call)
    if (call.requestSent) {
      void callRequest(url, { action: 'end', callId: call.id }, { keepalive: true }).catch(() => undefined)
    }
  }, [url])

  function end(reason: 'hangup' | 'connection-lost' = 'hangup') {
    const call = callRef.current
    if (!call) return
    callRef.current = null
    closeMedia(call)
    if (audioRef.current) audioRef.current.srcObject = null
    setPhase('ready')
    setMuted(false)
    if (call.requestSent) {
      void callRequest(url, { action: 'end', callId: call.id, reason }, { keepalive: true })
        .then(result => { if (call.connected && result.status === 'ended') onEnded() })
        .catch(() => undefined)
    }
  }

  async function openDialog() {
    checkRef.current?.abort()
    const controller = new AbortController()
    checkRef.current = controller
    setOpen(true)
    setPhase('checking')
    setConfigured(false)
    setError('')
    try {
      const result = await callRequest(url, { action: 'status' }, { signal: controller.signal })
      if (!controller.signal.aborted) {
        setConfigured(result.status === 'available')
        if (result.status !== 'available' && result.status !== 'unavailable') setError(t('语音通话暂不可用。'))
      }
    } catch {
      if (!controller.signal.aborted) setError(t('语音通话暂不可用。'))
    } finally {
      if (!controller.signal.aborted) setPhase('ready')
    }
  }

  async function start() {
    if (!configured || callRef.current) return
    setError('')
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection !== 'function') {
      setError(t('请通过 HTTPS 或 localhost 使用支持语音通话的浏览器。'))
      return
    }

    const call: VoiceCall = { id: crypto.randomUUID(), controller: new AbortController(), requestSent: false, connected: false }
    callRef.current = call
    setPhase('connecting')
    const isCurrent = () => callRef.current === call
    const fail = () => {
      if (!isCurrent()) return
      setError(t('语音通话失败，请重试。'))
      end('connection-lost')
    }
    try {
      const microphone = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!isCurrent()) {
        microphone.getTracks().forEach(track => track.stop())
        return
      }
      call.microphone = microphone
      call.connectTimer = setTimeout(fail, 40_000)
      const peer = new RTCPeerConnection()
      call.peer = peer
      call.channel = peer.createDataChannel('oai-events')
      call.channel.onmessage = event => {
        try {
          const message = JSON.parse(event.data)
          if (message?.type === 'error') fail()
        } catch {}
      }
      for (const track of microphone.getAudioTracks()) peer.addTrack(track, microphone)
      peer.ontrack = event => {
        if (audioRef.current) audioRef.current.srcObject = event.streams[0] ?? new MediaStream([event.track])
      }
      peer.onconnectionstatechange = () => {
        if (!isCurrent()) return
        if (peer.connectionState === 'failed' || peer.connectionState === 'closed') {
          fail()
        } else if (peer.connectionState === 'disconnected') {
          clearTimeout(call.disconnectTimer)
          call.disconnectTimer = setTimeout(fail, 8_000)
        } else if (peer.connectionState === 'connected') {
          clearTimeout(call.disconnectTimer)
          if (call.connected) return
          call.connected = true
          void callRequest(url, { action: 'connected', callId: call.id }, { signal: call.controller.signal }).then(result => {
            if (!isCurrent()) return
            if (result.status !== 'connected') return fail()
            clearTimeout(call.connectTimer)
            setPhase('connected')
          }).catch(fail)
        }
      }

      const offer = await peer.createOffer()
      await peer.setLocalDescription(offer)
      if (!isCurrent()) return
      call.requestSent = true
      const result = await callRequest(url, { action: 'start', callId: call.id, offer: peer.localDescription?.sdp }, { signal: call.controller.signal })
      if (!isCurrent()) return
      if (result.status === 'busy') {
        setError(t('你的账号已有一通语音通话。'))
        end()
        return
      }
      if (result.status !== 'accepted' || typeof result.answer !== 'string') {
        fail()
        return
      }
      await peer.setRemoteDescription({ type: 'answer', sdp: result.answer })
    } catch (failure) {
      if (!isCurrent()) return
      end('connection-lost')
      setError(t(failure instanceof DOMException && failure.name === 'NotAllowedError' ? '未获得麦克风权限。' : '语音通话连接失败。'))
    }
  }

  function toggleMute() {
    const microphone = callRef.current?.microphone
    if (!microphone) return
    for (const track of microphone.getAudioTracks()) track.enabled = muted
    setMuted(!muted)
  }

  return (
    <Dialog open={open} onOpenChange={next => {
      if (next) return void openDialog()
      checkRef.current?.abort()
      end()
      setOpen(false)
    }}>
      <DialogTrigger
        type="button"
        aria-label={t('语音通话')}
        aria-haspopup="dialog"
        className="bot-voice-call-trigger absolute end-3 top-4 z-20 grid size-9 place-items-center rounded-full border border-[var(--app-border)] bg-[var(--app-elevated)] hover:bg-[var(--app-hover)]"
      >
        <Phone size={16} aria-hidden />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('与 {name} 语音通话', { name })}</DialogTitle>
          <DialogDescription>{t('通话会将麦克风音频和最近的聊天内容发送给已配置的语音服务。')}</DialogDescription>
        </DialogHeader>
        <audio ref={audioRef} autoPlay aria-label={t('通话音频')} />
        <p role="status" className="text-sm text-[var(--app-muted)]">
          {phase === 'checking' ? t('正在检查语音服务…') :
            phase === 'connecting' ? t('正在连接语音…') :
              phase === 'connected' ? t('通话中') :
                configured ? t('可以开始通话。') : t('语音通话暂不可用。')}
        </p>
        {error ? <p role="alert" className="text-sm text-[var(--app-danger)]">{error}</p> : null}
        <div className="flex justify-end gap-2">
          {phase === 'connecting' || phase === 'connected' ? <>
            <Button type="button" variant="outline" disabled={phase !== 'connected'} onClick={toggleMute} aria-pressed={muted}>
              {muted ? <MicOff aria-hidden /> : <Mic aria-hidden />}{muted ? t('解除静音') : t('静音')}
            </Button>
            <Button type="button" variant="destructive" onClick={() => end()}><PhoneOff aria-hidden />{t('挂断')}</Button>
          </> : (
            <Button type="button" disabled={!configured || phase !== 'ready'} onClick={() => { void start() }}><Phone aria-hidden />{t('开始通话')}</Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
