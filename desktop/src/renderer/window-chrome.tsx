import { ArrowLeft, ArrowRight, Columns2, LayoutTemplate, MessageSquare, Minus, Network, PanelLeft, Square, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { WorkspaceWindowLayout, type DesktopWindowLayoutMode, type WorkspaceWindowNavigation } from '@/components/ui/workspace-window-layout'
import { WorkspaceNavigationRail } from '@/components/workspace-navigation'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useLocale, useT } from '@/lib/i18n/client'
import { desktopBridge } from './platform/desktop-bridge'
import { useDesktopRouter } from './router'

export function WindowChrome({ children, mode }: { children?: ReactNode; mode?: DesktopWindowLayoutMode }) {
  const bridge = desktopBridge()
  const trafficLights = useRef<HTMLDivElement>(null)
  const positionWindowButtons = bridge?.positionWindowButtons

  useLayoutEffect(() => {
    const anchor = trafficLights.current
    if (!anchor || !positionWindowButtons) return

    const syncPosition = () => {
      const { left, top } = anchor.getBoundingClientRect()
      void positionWindowButtons({ x: left, y: top })
    }
    const observer = new ResizeObserver(syncPosition)
    syncPosition()
    observer.observe(anchor)
    window.addEventListener('resize', syncPosition)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncPosition)
    }
  }, [mode, positionWindowButtons])

  if (!bridge?.windowControl) return null

  return (
    <header aria-label="Window" className="desktop-window-chrome">
      {positionWindowButtons && <div aria-hidden="true" className="desktop-window-traffic-lights" ref={trafficLights} />}
      {children}
      <div aria-hidden="true" className="desktop-window-drag" onDoubleClick={() => void bridge.windowControl('maximize')} />
      {!positionWindowButtons && (
        <div className="desktop-window-buttons">
          <button aria-label="Minimize window" title="Minimize" type="button" onClick={() => void bridge.windowControl('minimize')}><Minus size={13} /></button>
          <button aria-label="Toggle maximize window" title="Maximize or restore" type="button" onClick={() => void bridge.windowControl('maximize')}><Square size={11} /></button>
          <button aria-label="Close window" title="Close" type="button" onClick={() => void bridge.windowControl('close')}><X size={14} /></button>
        </div>
      )}
    </header>
  )
}

function pageLabel(pathname: string) {
  if (pathname === '/login') return '登录'
  if (pathname === '/register') return '注册'
  if (pathname === '/app/onboarding') return '工作区设置'
  if (pathname.startsWith('/settings')) return '设置'
  if (pathname.includes('/chat/')) return pathname.endsWith('/data') ? '数据库' : '聊天'
  if (pathname.endsWith('/projects')) return '项目'
  if (pathname.endsWith('/bots')) return 'Bot'
  if (pathname.split('/')[3] === 'knowledge') return '知识库'
  return '工作区'
}

function railPageLabel(pathname: string) {
  switch (pageLabel(pathname)) {
    case '设置': return '更多'
    case '数据库': return '项目'
    case '聊天': return '首页'
    case '项目': return '项目'
    case 'Bot': return 'Bot'
    case '知识库': return '知识库'
    default: return /^\/app\/[^/]+$/.test(pathname) ? '首页' : undefined
  }
}

const noAction = () => undefined

export function DesktopApplicationWindow({ children, connectionsOpen, initialLayout = 'standard', onOpenConnections }: {
  children: ReactNode
  connectionsOpen: boolean
  initialLayout?: DesktopWindowLayoutMode
  onOpenConnections: () => void
}) {
  const router = useDesktopRouter()
  const t = useT()
  const chinese = useLocale().startsWith('zh')
  const [mode, setMode] = useState(initialLayout)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const routeViewport = useRef<HTMLDivElement>(null)
  const [chat, setChat] = useState<HTMLDivElement | null>(null)
  const [sidebarFits, setSidebarFits] = useState(() => window.innerWidth >= 768)
  const [chatFits, setChatFits] = useState(() => window.innerWidth >= 1120)
  const [navigation, setNavigationState] = useState<{ owner: symbol | null; value: WorkspaceWindowNavigation } | null>(null)
  const setNavigation = useCallback((owner: symbol, value: WorkspaceWindowNavigation | null) => {
    setNavigationState((current) => {
      if (value) return { owner, value }
      return current?.owner === owner ? { owner: null, value: current.value } : current
    })
  }, [])
  const layout = useMemo(() => ({ sidebar: sidebarFits, chat: chatFits || mode === 'conversation' ? chat : null, mode, setNavigation }), [sidebarFits, chatFits, chat, mode, setNavigation])
  const sessionEntry = ['/login', '/register', '/app/onboarding'].includes(router.pathname)
  const visibleNavigation = sessionEntry ? null : navigation?.value
  const interactive = Boolean(visibleNavigation && navigation?.owner)
  const railLabel = railPageLabel(router.pathname)
  const activePage = railLabel ? t(railLabel) : visibleNavigation?.rail.activePage
  const sidebarLabel = t(visibleNavigation?.sidebar.collapsed ? '展开侧边栏' : '收起侧边栏')
  const layoutLabel = chinese ? '窗口布局' : 'Window layout'
  const pinnedSidebar = sidebarFits && visibleNavigation && !visibleNavigation.sidebar.collapsed ? visibleNavigation.rail.sidebarWidth : 0

  async function changeLayout(next: string) {
    const bridge = desktopBridge()
    if (!bridge || saving || next === mode || (next !== 'standard' && next !== 'conversation')) return
    setSaving(true)
    setSaveError(false)
    try { setMode(await bridge.setWindowLayout(next)) }
    catch { setSaveError(true) }
    finally { setSaving(false) }
  }

  useEffect(() => {
    if (sessionEntry) setNavigationState(null)
  }, [sessionEntry])
  useLayoutEffect(() => {
    routeViewport.current?.scrollTo(0, 0)
  }, [router.pathname])

  useEffect(() => {
    const sidebarQuery = window.matchMedia('(min-width: 768px)')
    const chatQuery = window.matchMedia('(min-width: 1120px)')
    const sync = () => { setSidebarFits(sidebarQuery.matches); setChatFits(chatQuery.matches) }
    sidebarQuery.addEventListener('change', sync)
    chatQuery.addEventListener('change', sync)
    sync()
    return () => {
      sidebarQuery.removeEventListener('change', sync)
      chatQuery.removeEventListener('change', sync)
    }
  }, [])

  return (
    <WorkspaceWindowLayout.Provider value={layout}>
      <div className="desktop-window-shell" data-desktop-layout={mode} data-conversation-active={Boolean(visibleNavigation && pageLabel(router.pathname) === '聊天')}
        data-sidebar-pinned={pinnedSidebar > 0} style={{ '--desktop-layout-sidebar-width': `${pinnedSidebar}px` } as CSSProperties}>
      <WindowChrome mode={mode}>
        <div className="desktop-window-leading">
        <nav aria-label={t('历史记录')} className="desktop-window-history">
          <button aria-label={t('后退')} className="desktop-window-control" disabled={!window.navigation?.canGoBack}
            onClick={router.back} title={t('后退')} type="button"><ArrowLeft aria-hidden size={15} /></button>
          <button aria-label={t('前进')} className="desktop-window-control" disabled={!window.navigation?.canGoForward}
            onClick={router.forward} title={t('前进')} type="button"><ArrowRight aria-hidden size={15} /></button>
        </nav>
        <div className="desktop-window-sidebar-slot">
          {sidebarFits && visibleNavigation && (
            <button aria-controls="workspace-chat-sidebar" aria-expanded={!visibleNavigation.sidebar.collapsed}
              aria-label={sidebarLabel} className="desktop-window-control" disabled={!interactive}
              onClick={visibleNavigation.sidebar.toggle} ref={interactive ? visibleNavigation.sidebar.ref : undefined}
              title={sidebarLabel} type="button"><PanelLeft aria-hidden size={16} /></button>
          )}
        </div>
        </div>
        <div className="desktop-window-context">
          <div className="desktop-window-chat-slot" ref={setChat} />
          <span className="desktop-window-page-label">{t(pageLabel(router.pathname))}</span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger render={<button aria-label={layoutLabel} className="desktop-window-control" disabled={saving} title={layoutLabel} type="button" />}>
            <LayoutTemplate aria-hidden size={16} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56" sideOffset={8}>
            <DropdownMenuRadioGroup value={mode} onValueChange={(next) => void changeLayout(next)}>
              <DropdownMenuRadioItem closeOnClick value="standard"><Columns2 aria-hidden />{chinese ? '标准' : 'Standard'}</DropdownMenuRadioItem>
              <DropdownMenuRadioItem closeOnClick value="conversation"><MessageSquare aria-hidden />{chinese ? '会话优先' : 'Conversation focus'}</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <button aria-expanded={connectionsOpen} aria-label="Connections" className="desktop-window-control desktop-window-connections"
          onClick={onOpenConnections} title="Connections" type="button"><Network aria-hidden size={15} /></button>
      </WindowChrome>
      <div className="desktop-window-content">
        {visibleNavigation && (
          <div className="desktop-window-rail" data-openlink-theme={visibleNavigation.theme}>
            <WorkspaceNavigationRail {...visibleNavigation.rail} activePage={activePage} persistent
              botSidebar={interactive ? visibleNavigation.rail.botSidebar : undefined}
              onCloseMobile={interactive ? visibleNavigation.rail.onCloseMobile : noAction}
              onHistory={interactive ? visibleNavigation.rail.onHistory : undefined}
              onLeave={interactive ? visibleNavigation.rail.onLeave : undefined}
              onPeek={interactive ? visibleNavigation.rail.onPeek : undefined} />
          </div>
        )}
        <div className="desktop-window-route" ref={routeViewport}>{children}</div>
      </div>
      {saveError && <div className="desktop-window-layout-error" role="alert">{chinese ? '布局保存失败，请重试。' : 'Could not save the window layout. Try again.'}</div>}
      </div>
    </WorkspaceWindowLayout.Provider>
  )
}
