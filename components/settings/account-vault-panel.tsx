'use client'

import { KeyRound, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { VaultLogin } from '@/lib/account-vault'
import { useT } from '@/lib/i18n/client'

type Draft = Pick<VaultLogin, 'name' | 'origin' | 'username'> & { id?: string; password: string }
const emptyDraft = { name: '', origin: '', username: '', password: '' }

export function AccountVaultPanel() {
  const t = useT()
  const [logins, setLogins] = useState<VaultLogin[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/account-vault', { cache: 'no-store', signal: controller.signal }).then(async response => {
      const value = await response.json()
      if (!response.ok) throw new Error(value.error)
      if (!controller.signal.aborted) setLogins(value.logins)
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
      : error ? t('无法更新保险柜，请重试。') : ''

  return (
    <section className="mx-auto grid max-w-2xl gap-5 text-[var(--app-foreground)]">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('保险柜')}</h1>
          <p className="mt-1 text-sm text-[var(--app-muted)]">{t('用加密保险柜保存你的网站登录凭据。')}</p>
        </div>
        {logins && !draft && <Button disabled={busy} onClick={() => { setDraft(emptyDraft); setConfirmDelete(null); setError('') }} type="button" size="sm"><Plus aria-hidden="true" />{t('添加登录项')}</Button>}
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
        {logins?.map(login => <li key={login.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <KeyRound className="shrink-0 text-[var(--app-muted)]" aria-hidden="true" size={17} />
            <div className="min-w-0"><p className="break-words text-sm font-semibold">{login.name}</p><p className="break-words text-xs text-[var(--app-muted)]">{[login.origin, login.username].filter(Boolean).join(' · ')}</p></div>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {confirmDelete === login.id ? <>
              <Button disabled={busy} size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>{t('取消')}</Button>
              <Button disabled={busy} size="sm" variant="destructive" onClick={() => void update({ action: 'remove', id: login.id })}>{t('确认删除')}</Button>
            </> : <>
              <Button disabled={busy || !!draft} size="sm" variant="ghost" onClick={() => { setDraft({ id: login.id, name: login.name, origin: login.origin, username: login.username, password: '' }); setError(''); setConfirmDelete(null) }}>{t('编辑')}</Button>
              <Button disabled={busy || !!draft} size="sm" variant="ghost" onClick={() => { setConfirmDelete(login.id); setError('') }}>{t('删除')}</Button>
            </>}
          </div>
        </li>)}
      </ul>}
    </section>
  )
}
