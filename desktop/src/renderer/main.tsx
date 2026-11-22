import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

import './styles.css'
import './platform/monaco-workers'

import { DesktopApp } from './app'
import { desktopDemoEnabled, fetchCapabilities, installRuntimeMeta } from './platform/api'
import { desktopBridge } from './platform/desktop-bridge'
import { loadInitialMessages } from './providers'
import { DesktopStartupError } from './startup-error'
import { WindowChrome } from './window-chrome'

async function bootstrap() {
  const root = createRoot(document.getElementById('root')!)
  const bridge = desktopBridge()
  const nativeWindow = Boolean(bridge?.windowControl)
  const demo = desktopDemoEnabled()
  if (demo && window.location.pathname === '/demo-source') {
    const { DemoSource } = await import('@/packages/openlink-demo/src/source')
    root.render(<DemoSource />)
    return
  }
  if (demo) document.documentElement.dataset.openlinkDemo = 'true'
  const DemoControls = demo ? (await import('@/packages/openlink-demo/src/controls')).DemoControls : null
  const render = (body: ReactNode) => root.render(
    <StrictMode>{body}{DemoControls && <DemoControls />}</StrictMode>,
  )

  try {
    const [capabilities, state] = await Promise.all([fetchCapabilities(), nativeWindow ? bridge?.getState().catch(() => null) : null])
    installRuntimeMeta(capabilities.publicConfig)
    const { locale, messages } = await loadInitialMessages()
    document.documentElement.lang = locale
    render(<DesktopApp capabilities={capabilities} locale={locale} messages={messages} windowLayout={state?.windowLayout} />)
  } catch (error) {
    const startup = <DesktopStartupError error={error} />
    render(nativeWindow ? <><WindowChrome /><div className="desktop-window-content">{startup}</div></> : startup)
  }
}

void bootstrap()
