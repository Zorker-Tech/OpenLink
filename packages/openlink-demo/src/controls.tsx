import { useCallback, useEffect, useRef, useState } from 'react'
import './controls.css'

const api = '/__openlink/demo'
const confirmPath = '/auth/confirm?token_hash=openlink-demo'

interface DemoState {
  version: number
  step: string
  mode: 'local' | 'cloud'
  phase: string
  credentials: { email: string; password: string; inviteCode: string }
  steps: Array<{ id: string; label: string; seed: string }>
}

export function DemoControls() {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<DemoState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ball = useRef<HTMLButtonElement>(null)
  const firstControl = useRef<HTMLButtonElement>(null)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(api + '/state', { cache: 'no-store', signal })
      if (!response.ok) throw new Error()
      setState(await response.json() as DemoState)
      setError('')
    } catch {
      if (!signal?.aborted) setError('读取 Demo 状态失败，请重新打开面板。')
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void refresh(controller.signal)
    firstControl.current?.focus()
    const timer = window.setInterval(() => void refresh(controller.signal), 1500)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [open, refresh])

  const dismiss = () => {
    setOpen(false)
    ball.current?.focus()
  }

  async function replay(step?: string, reset = false) {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(api + '/replay', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ step, reset }),
      })
      if (!response.ok) throw new Error()
      const { path } = await response.json() as { path?: string }
      if (!path || !/^\/(?![\/\\])/.test(path)) throw new Error()
      if (reset) {
        for (const key of Object.keys(localStorage)) {
          if (/^(openlink[-:]|sb-)/.test(key)) localStorage.removeItem(key)
        }
      }
      // Reload the renderer so form state and previously opened workspace tabs
      // cannot leak into a replay of the same route.
      if (new URL(path, location.origin).href === location.href) location.reload()
      else location.assign(path)
    } catch {
      setError('重放失败，请重试。')
      setBusy(false)
    }
  }

  return (
    <div className="openlink-demo-control">
      {open && (
        <section aria-label="Demo 调试面板" className="openlink-demo-panel" id="openlink-demo-panel"
          onKeyDown={(event) => { if (event.key === 'Escape') dismiss() }}>
          <header>
            <div>
              <h2>Demo 调试</h2>
              {state && <p aria-live="polite">{state.mode === 'cloud' ? 'Cloud' : '自托管'} · {state.steps.find(({ id }) => id === state.step)?.label ?? state.step}</p>}
            </div>
            <button className="openlink-demo-dismiss" ref={firstControl} type="button" aria-label="关闭 Demo 面板" onClick={dismiss}>×</button>
          </header>
          {state && (
            <>
              <div className="openlink-demo-credentials">
                <span>演示账号</span><code>{state.credentials.email}</code>
                <span>演示密码</span><code>{state.credentials.password}</code>
                <span>组织邀请码</span><code>{state.credentials.inviteCode}</code>
              </div>
              {state.phase === 'confirmation' && <a className="openlink-demo-confirm" href={confirmPath}>打开演示确认链接</a>}
              <div className="openlink-demo-steps">
                {['流程重放', '功能预览'].map((label, index) => (
                  <section key={label}>
                    <h3>{label}</h3>
                    <div>
                      {state.steps.filter(({ seed }) => (seed === 'ready') === Boolean(index)).map((step) => (
                        <button key={step.id} type="button" aria-current={state.step === step.id ? 'step' : undefined} disabled={busy}
                          onClick={() => void replay(step.id)}>{step.label}</button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <footer>
                <button type="button" disabled={busy} onClick={() => void replay(undefined, true)}>重置数据并返回登录</button>
              </footer>
            </>
          )}
          {error && <p className="openlink-demo-error" role="alert">{error}</p>}
        </section>
      )}
      <button className="openlink-demo-ball" type="button" ref={ball} aria-label="Demo 调试" title="Demo 调试"
        aria-controls={open ? 'openlink-demo-panel' : undefined} aria-expanded={open} onClick={() => open ? dismiss() : setOpen(true)}>
        <span aria-hidden="true">Demo</span>
      </button>
    </div>
  )
}
