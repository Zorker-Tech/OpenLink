'use client'

import { Cable, ExternalLink, Link2, Plus, Search } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { BOT_EVENT_CHANNELS, BOT_MCP_CATALOG, type BotChannelProvider, type BotConnectorSettings, type BotMcpConnection } from '@/lib/bot-connectors'
import type { BotSummary } from '@/lib/bot-types'
import { useT } from '@/lib/i18n/client'

type McpDraft = { kind: 'mcp'; id?: string; name: string; url: string; header: string; credential?: string }
type ChannelDraft = { kind: 'channel'; provider: BotChannelProvider; eventType: string; scope: string; instruction: string; secret: string }
type Draft = McpDraft | ChannelDraft
type Snapshot = { botId: string; settings: BotConnectorSettings; eventAgentId: string }

const label = 'block space-y-1.5 text-sm font-medium'
const card = 'rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4'
const quiet = 'text-sm text-[var(--app-muted)]'
const actionButton = 'min-h-8 px-2'

function draftMcp(item?: BotMcpConnection): McpDraft {
  return { kind: 'mcp', id: item?.id, name: item?.name ?? '', url: item?.url ?? '', header: item?.credentialHeader ?? 'Authorization' }
}

export function BotConnectorsDialog({ activeId, bots }: {
  activeId: string
  bots: readonly Pick<BotSummary, 'id' | 'kind' | 'name'>[]
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'mcp' | 'channels'>('mcp')
  const [selected, setSelected] = useState('')
  const [loaded, setSnapshot] = useState<Snapshot | null>(null)
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const availableBots = bots.filter(bot => bot.kind === 'bot')
  const botId = availableBots.some(bot => bot.id === selected) ? selected : ''
  const snapshot = loaded?.botId === botId ? loaded : null
  const path = '/api/bots/' + encodeURIComponent(botId) + '/connectors'

  useEffect(() => {
    if (!open || !botId) return
    const controller = new AbortController()
    void fetch(path, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
      const value = await response.json()
      if (!response.ok) throw new Error(value.error)
      if (!controller.signal.aborted) setSnapshot({ ...value, botId } as Snapshot)
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'CONNECTORS_UNAVAILABLE')
    })
    return () => controller.abort()
  }, [botId, open, path])

  function changeOpen(value: boolean) {
    setOpen(value)
    setDraft(null)
    setNotice('')
    setError('')
    setSnapshot(null)
    if (value) {
      setSelected(availableBots.some(bot => bot.id === activeId) ? activeId : availableBots[0]?.id ?? '')
      setSearch('')
    }
  }

  async function update(body: Record<string, unknown>) {
    if (!botId || busy) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const response = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const value = await response.json()
      if (!response.ok) throw new Error(value.error)
      setSnapshot({ ...value, botId } as Snapshot)
      setDraft(null)
      if (typeof value.checked === 'boolean') {
        if (value.checked) setNotice(t('连接测试成功。'))
        else setError('MCP_CONNECTION_FAILED')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'CONNECTORS_UNAVAILABLE')
    } finally {
      setBusy(false)
    }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    if (draft?.kind === 'mcp') {
      void update({ action: 'save-mcp', id: draft.id, name: draft.name, url: draft.url, credentialHeader: draft.header, credential: draft.credential })
    } else if (draft?.kind === 'channel') {
      void update({ action: 'save-channel', provider: draft.provider, eventType: draft.eventType, scope: draft.scope, instruction: draft.instruction, secret: draft.secret })
    }
  }

  function eventUrl(provider: BotChannelProvider) {
    if (!snapshot || typeof window === 'undefined') return ''
    return new URL(path + '/events/' + provider + '?agent=' + encodeURIComponent(snapshot.eventAgentId), window.location.origin).href
  }

  const errorText = error === 'MCP_CONNECTION_FAILED' ? t('连接测试失败。请检查地址、权限和凭据。')
    : error === 'CONNECTORS_REQUIRE_LOCAL_RUNTIME' ? t('连接器配置目前仅在本地模式可用。')
      : error === 'INVALID_CHANNEL_CONFIGURATION' ? t('请填写有效的渠道范围、签名密钥和事件指令。')
        : error === 'INVALID_MCP_CONFIGURATION' ? t('请检查 HTTPS 地址、请求头名称和凭据。')
          : error ? t('无法加载或保存连接器。请稍后重试。') : ''
  const results = BOT_MCP_CATALOG.filter(item => (item.name + ' ' + item.url).toLowerCase().includes(search.trim().toLowerCase()))

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={<button aria-label={t('连接器')} title={t('连接器')} type="button" className="workspace-rail-button" />}>
        <Cable aria-hidden="true" size={18} />
      </DialogTrigger>
      <DialogContent className="flex max-h-[min(780px,calc(100dvh-2rem))] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[900px]">
        <header className="border-b border-[var(--app-border)] px-5 py-5 sm:px-7">
          <DialogTitle className="text-lg">{t('连接器')}</DialogTitle>
          <DialogDescription className="mt-2">{t('为 Bot 配置 MCP 工具和外部事件。')}</DialogDescription>
        </header>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--app-border)] px-5 py-3 sm:px-7">
          <div className="inline-flex gap-1 rounded-full bg-[var(--app-surface)] p-1">
            <Button aria-pressed={tab === 'mcp'} className="rounded-full" onClick={() => { setTab('mcp'); setDraft(null) }} size="sm" type="button" variant={tab === 'mcp' ? 'secondary' : 'ghost'}>{t('MCP 服务器')}</Button>
            <Button aria-pressed={tab === 'channels'} className="rounded-full" onClick={() => { setTab('channels'); setDraft(null) }} size="sm" type="button" variant={tab === 'channels' ? 'secondary' : 'ghost'}>{t('事件渠道')}</Button>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            {t('Bot')}
            <select className="max-w-48 rounded-lg border border-[var(--app-border)] bg-[var(--app-background)] px-2 py-1.5" disabled={busy || !availableBots.length} onChange={event => {
              setSelected(event.target.value)
              setDraft(null)
              setSnapshot(null)
              setNotice('')
              setError('')
            }} value={botId}>
              {!botId && <option disabled value="">{availableBots.length ? t('选择 Bot') : t('暂无 Bot')}</option>}
              {availableBots.map(bot => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
            </select>
          </label>
        </div>

        <div className="min-h-0 overflow-y-auto px-5 py-5 sm:px-7">
          {errorText && <p className="mb-4 rounded-lg border border-[var(--app-border)] px-3 py-2 text-sm text-[var(--app-foreground)]" role="alert">{errorText}</p>}
          {notice && <p className="mb-4 text-sm" role="status">{notice}</p>}
          {draft ? (
            <form className="mx-auto grid max-w-xl gap-4" onSubmit={save}>
              {draft.kind === 'mcp' ? <>
                <label className={label}>{t('服务器名称')}<Input value={draft.name} maxLength={100} onChange={event => setDraft({ ...draft, name: event.target.value })} required /></label>
                <label className={label}>{t('服务器地址')}<Input value={draft.url} type="url" placeholder="https://example.com/mcp" maxLength={2048} onChange={event => setDraft({ ...draft, url: event.target.value })} required /></label>
                <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
                  <label className={label}>{t('凭据请求头')}<Input value={draft.header} maxLength={64} onChange={event => setDraft({ ...draft, header: event.target.value })} required /></label>
                  <label className={label}>{t('凭据值')}<Input autoComplete="off" type="password" value={draft.credential ?? ''} maxLength={4096} onChange={event => setDraft({ ...draft, credential: event.target.value })} placeholder={t('按提供方要求填写')} /></label>
                </div>
                <p className={quiet}>{t('凭据由你提供，保存后只显示是否已配置。')}</p>
                {snapshot?.settings.mcp.find(item => item.id === draft.id)?.hasCredential && <div className="flex items-center gap-2">
                  <span className={quiet}>{draft.credential === '' ? t('保存时移除已存凭据') : t('已保存凭据')}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setDraft({ ...draft, credential: draft.credential === '' ? undefined : '' })}>{draft.credential === '' ? t('撤销') : t('移除凭据')}</Button>
                </div>}
              </> : <>
                <label className={label}>{draft.provider === 'github' ? t('仓库') : t('频道 ID')}
                  <Input value={draft.scope} onChange={event => setDraft({ ...draft, scope: event.target.value })} placeholder={draft.provider === 'github' ? 'owner/repository' : 'C0123456789'} maxLength={160} required />
                </label>
                <label className={label}>{t('事件类型')}
                  <select className="h-9 w-full rounded-lg border border-[var(--app-border)] bg-[var(--app-background)] px-2" value={draft.eventType} onChange={event => setDraft({ ...draft, eventType: event.target.value })}>
                    {BOT_EVENT_CHANNELS.find(item => item.provider === draft.provider)?.events.map(item => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
                  </select>
                </label>
                <label className={label}>{t('签名密钥')}
                  <Input value={draft.secret} type="password" autoComplete="off" onChange={event => setDraft({ ...draft, secret: event.target.value })} minLength={16} maxLength={500} required={!snapshot?.settings.channels.some(item => item.provider === draft.provider)} />
                </label>
                <label className={label}>{t('事件指令')}
                  <textarea className="min-h-24 w-full rounded-lg border border-[var(--app-border)] bg-[var(--app-background)] p-2 font-normal" value={draft.instruction} onChange={event => setDraft({ ...draft, instruction: event.target.value })} maxLength={1500} required />
                </label>
                <label className={label}>{t('Webhook 地址')}<Input value={eventUrl(draft.provider)} readOnly onFocus={event => event.currentTarget.select()} /></label>
                <p className={quiet}>{t('提供方需要能够访问此地址。公网使用时请通过 HTTPS 暴露 Webhook。')}</p>
              </>}
              <div className="flex justify-end gap-2">
                <Button disabled={busy} type="button" variant="ghost" onClick={() => setDraft(null)}>{t('取消')}</Button>
                <Button disabled={busy || !snapshot} type="submit">{t('保存')}</Button>
              </div>
            </form>
          ) : tab === 'mcp' ? (
            <div className="grid gap-5">
              {(snapshot?.settings.mcp.length ?? 0) > 0 && <section aria-label={t('已配置的连接器')} className="grid gap-2">
                <h3 className="text-sm font-semibold">{t('已配置的连接器')}</h3>
                {snapshot?.settings.mcp.map(connection => <div className={card + ' flex flex-wrap items-center justify-between gap-2 py-2.5'} key={connection.id}>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{connection.name}</p>
                    <p className={quiet}>{connection.checkedAt ? t('连接正常 · {count} 个工具', { count: connection.toolCount ?? 0 }) : t('尚未验证连接')}</p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <Button className={actionButton} disabled={busy} size="sm" type="button" variant="ghost" onClick={() => void update({ action: 'check-mcp', id: connection.id })}>{t('测试连接')}</Button>
                    <Button className={actionButton} disabled={busy} size="sm" type="button" variant="ghost" onClick={() => setDraft(draftMcp(connection))}>{t('编辑')}</Button>
                    <Button className={actionButton} disabled={busy} size="sm" type="button" variant="ghost" onClick={() => void update({ action: 'remove-mcp', id: connection.id })}>{t('断开连接')}</Button>
                  </div>
                </div>)}
              </section>}
              <div className="flex flex-wrap gap-2">
                <div className="relative min-w-40 flex-1">
                  <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-3 size-4" />
                  <Input aria-label={t('搜索连接器')} className="pl-9" placeholder={t('搜索连接器')} value={search} onChange={event => setSearch(event.target.value)} />
                </div>
                <Button disabled={!snapshot || busy} onClick={() => setDraft(draftMcp())} type="button" variant="outline"><Plus aria-hidden="true" />{t('添加自定义 MCP')}</Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {results.map(item => <article className={card + ' flex min-w-0 flex-col justify-between gap-3'} key={item.url}>
                  <div className="flex min-w-0 gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[var(--app-border)]"><Link2 aria-hidden="true" size={17} /></span>
                    <div className="min-w-0"><h3 className="font-medium">{item.name}</h3><p className={quiet + ' truncate'} title={item.url}>{item.url}</p></div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <a className={quiet + ' inline-flex items-center gap-1 hover:underline'} href={item.docs} rel="noreferrer" target="_blank">{t('配置文档')}<ExternalLink aria-hidden="true" size={13} /></a>
                    <Button disabled={!snapshot || busy} size="sm" type="button" variant="outline" onClick={() => setDraft({ ...draftMcp(), name: item.name, url: item.url })}>{t('配置')}</Button>
                  </div>
                </article>)}
              </div>
              {!results.length && <p className={quiet}>{t('没有匹配的连接器。')}</p>}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {BOT_EVENT_CHANNELS.map(item => {
                const saved = snapshot?.settings.channels.find(channel => channel.provider === item.provider)
                return <article className={card + ' flex flex-col gap-3'} key={item.provider}>
                  <h3 className="font-medium">{item.name}</h3>
                  <p className={quiet}>{saved?.scope ?? t('接收已验证的事件并交给当前 Bot。')}</p>
                  {saved && <Input aria-label={t('Webhook 地址')} readOnly value={eventUrl(item.provider)} onFocus={event => event.currentTarget.select()} />}
                  <div className="flex flex-wrap items-center gap-2">
                    <a className={quiet + ' mr-auto inline-flex items-center gap-1 hover:underline'} href={item.docs} rel="noreferrer" target="_blank">{t('配置文档')}<ExternalLink aria-hidden="true" size={13} /></a>
                    {saved && <Button disabled={busy} size="sm" type="button" variant="ghost" onClick={() => void update({ action: 'remove-channel', provider: item.provider })}>{t('断开连接')}</Button>}
                    <Button disabled={!snapshot || busy} size="sm" type="button" variant="outline" onClick={() => setDraft({ kind: 'channel', provider: item.provider, eventType: saved?.eventType ?? item.events[0].id, scope: saved?.scope ?? '', instruction: saved?.instruction ?? '', secret: '' })}>{t('配置')}</Button>
                  </div>
                </article>
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
