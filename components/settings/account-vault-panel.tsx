'use client'

import { KeyRound, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { VaultBot, VaultLogin } from '@/lib/account-vault'
import { useT } from '@/lib/i18n/client'

type Draft = Pick<VaultLogin, 'name' | 'origin' | 'username'> & { id?: string; password: string }
const emptyDraft = { name: '', origin: '', username: '', password: '' }

export function AccountVaultPanel() {
  const t = useT()
  const [logins, setLogins] = useState<VaultLogin[] | null>(null)
  const [bots, setBots] = useState<VaultBot[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [permissionLoginId, setPermissionLoginId] = useState<string | null>(null)
  const [selectedBotId, setSelectedBotId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/account-vault', { cache: 'no-store', signal: controller.signal }).then(async response => {
      const value = await response.json()
      if (!response.ok) throw new Error(value.error)
      if (!controller.signal.aborted) {
        setLogins(value.logins)
        setBots(value.bots ?? [])
      }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'VAULT_UNAVAILABLE')
    })
    return () => controller.abort()
  }, [])

  async function update(body: Record<string, unknown>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/account-vault', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(body),
      })
      const value = await response.json()
      if (!response.ok) throw new Error(value.error)
      setLogins(value.logins)
      setDraft(null)
      setConfirmDelete(null)
      setSelectedBotId('')
      if (body.action === 'remove' && permissionLoginId === body.id) setPermissionLoginId(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'VAULT_UNAVAILABLE')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft) return
    const { password, ...login } = draft
    void update({ action: 'save', ...login, ...(password ? { password } : {}) })
  }

  const errorMessage = error === 'VAULT_REQUIRES_LOCAL_RUNTIME' ? t('保险柜目前在本地模式可用。')
    : error === 'INVALID_VAULT_LOGIN' ? t('请检查网站和密码。更改网站或账号时需要重新填写密码。')
      : error === 'VAULT_LOGIN_CHANGED' ? t('登录项已更改。请刷新后重新授权。')
      : error ? t('无法更新保险柜，请重试。') : ''
  const permissionLogin = logins?.find(login => login.id === permissionLoginId)
  const authorizedIds = permissionLogin?.authorizedBotIds ?? []
  const availableBots = bots.filter(bot => !authorizedIds.includes(bot.id))
  const botLabel = (bot: VaultBot) => bot.workspaceName ? `${bot.name} · ${bot.workspaceName}` : bot.name

  return (
    <section className="mx-auto grid max-w-2xl gap-5 text-[var(--app-foreground)]">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('保险柜')}</h1>
          <p className="mt-1 text-sm text-[var(--app-muted)]">{t('用加密保险柜保存你的网站登录凭据。')}</p>
        </div>
        {logins && !draft && <Button disabled={busy} onClick={() => { setDraft(emptyDraft); setConfirmDelete(null); setPermissionLoginId(null); setError('') }} type="button" size="sm"><Plus aria-hidden="true" />{t('添加登录项')}</Button>}
      </header>
      {errorMessage && <p role="alert" className="rounded-lg border border-[var(--app-border)] px-3 py-2 text-sm text-[var(--app-danger)]">{errorMessage}</p>}
      {draft && <form onSubmit={save} autoComplete="off" className="grid gap-4 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
        <label className="grid gap-1.5 text-sm">{t('名称')}<Input required maxLength={150} disabled={busy} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label className="grid gap-1.5 text-sm">{t('网站地址')}<Input required type="url" maxLength={2048} disabled={busy} placeholder="https://example.com" value={draft.origin} onChange={event => setDraft({ ...draft, origin: event.target.value })} /></label>
        <label className="grid gap-1.5 text-sm">{t('用户名')}<Input maxLength={256} disabled={busy} autoComplete="off" value={draft.username} onChange={event => setDraft({ ...draft, username: event.target.value })} /></label>
        <label className="grid gap-1.5 text-sm">{t('密码')}<Input required={!draft.id} type="password" maxLength={4096} autoComplete="new-password" disabled={busy} placeholder={draft.id ? t('留空保留现有密码') : undefined} value={draft.password} onChange={event => setDraft({ ...draft, password: event.target.value })} /></label>
        <div className="flex justify-end gap-2">
          <Button disabled={busy} type="button" variant="ghost" size="sm" onClick={() => { setDraft(null); setError('') }}>{t('取消')}</Button>
          <Button disabled={busy} type="submit" size="sm">{t('保存')}</Button>
        </div>
      </form>}
      {!logins && !error && <p role="status" className="text-sm text-[var(--app-muted)]">{t('加载中')}</p>}
      {logins?.length === 0 && !draft && <p className="rounded-xl border border-[var(--app-border)] px-4 py-6 text-sm text-[var(--app-muted)]">{t('保险柜里还没有登录项。')}</p>}
      {Boolean(logins?.length) && <ul className="grid gap-2" aria-label={t('登录项')}>
        {logins?.map(login => <li key={login.id} className="grid gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <KeyRound className="shrink-0 text-[var(--app-muted)]" aria-hidden="true" size={17} />
              <div className="min-w-0"><p className="break-words text-sm font-semibold">{login.name}</p><p className="break-words text-xs text-[var(--app-muted)]">{[login.origin, login.username].filter(Boolean).join(' · ')}</p></div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {confirmDelete === login.id ? <>
                <Button disabled={busy} size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>{t('取消')}</Button>
                <Button disabled={busy} size="sm" variant="destructive" onClick={() => void update({ action: 'remove', id: login.id })}>{t('确认删除')}</Button>
              </> : <>
                <Button disabled={busy || !!draft} size="sm" variant="ghost" aria-expanded={permissionLoginId === login.id} aria-controls={`vault-permissions-${login.id}`} onClick={() => {
                  setPermissionLoginId(current => current === login.id ? null : login.id)
                  setSelectedBotId('')
                  setError('')
                }}>{t('Bot 授权')}</Button>
                <Button disabled={busy || !!draft} size="sm" variant="ghost" onClick={() => { setDraft({ id: login.id, name: login.name, origin: login.origin, username: login.username, password: '' }); setError(''); setConfirmDelete(null); setPermissionLoginId(null) }}>{t('编辑')}</Button>
                <Button disabled={busy || !!draft} size="sm" variant="ghost" onClick={() => { setConfirmDelete(login.id); setError('') }}>{t('删除')}</Button>
              </>}
            </div>
          </div>
          {permissionLogin?.id === login.id && <div id={`vault-permissions-${login.id}`} className="grid gap-2 border-t border-[var(--app-border)] pt-3">
            <p className="break-all text-xs text-[var(--app-muted)]">{t('授权仅适用于 {site}。', { site: login.origin })}</p>
            {authorizedIds.length > 0 && <ul className="grid gap-1" aria-label={t('已授权的 Bot')}>
              {authorizedIds.map(botId => {
                const bot = bots.find(candidate => candidate.id === botId)
                const label = bot ? botLabel(bot) : t('不可用的 Bot')
                return <li key={botId} className="flex min-w-0 items-center justify-between gap-3 text-sm">
                  <span className="break-words">{label}</span>
                  <Button disabled={busy} type="button" size="sm" variant="ghost" aria-label={t('撤销 {name} 的授权', { name: label })} onClick={() => void update({ action: 'revoke', id: login.id, botId })}>{t('撤销授权')}</Button>
                </li>
              })}
            </ul>}
            {login.origin.startsWith('https://') && availableBots.length > 0 ? <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
              event.preventDefault()
              if (selectedBotId) void update({ action: 'grant', id: login.id, botId: selectedBotId, origin: login.origin, updatedAt: login.updatedAt })
            }}>
              <label className="grid min-w-0 flex-1 gap-1.5 text-sm">{t('选择 Bot')}
                <select className="h-8 rounded-md border border-[var(--app-control-border)] bg-[var(--app-background)] px-2 text-sm" required disabled={busy} value={selectedBotId} onChange={event => setSelectedBotId(event.target.value)}>
                  <option value="">{t('请选择')}</option>
                  {availableBots.map(bot => <option key={bot.id} value={bot.id}>{botLabel(bot)}</option>)}
                </select>
              </label>
              <Button disabled={busy || !selectedBotId} type="submit" size="sm">{t('授权')}</Button>
            </form> : <p className="text-xs text-[var(--app-muted)]">{t(login.origin.startsWith('https://') ? '没有可新增授权的 Bot。' : '只有 HTTPS 网站支持 Bot 授权。')}</p>}
          </div>}
        </li>)}
      </ul>}
    </section>
  )
}
