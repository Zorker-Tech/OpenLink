'use client'

import { CircleHelp, ListChecks, LockKeyhole, Monitor } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import type { ConfirmationEntry } from '@zorker/bot-demo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/client'

type Question = ConfirmationEntry['confirmation']
type Resolve = (id: string, approved: boolean, value?: string) => Promise<void>
type SaveLogin = (id: string, username: string, password: string) => Promise<{ resumed: boolean }>

const control = 'w-full rounded-md border border-[var(--app-control-border)] bg-[var(--app-background)] px-3 py-2 text-sm'

export function BotComputerHandoffCard({ question, computerOpen, busy, onOpen, onAnswer }: {
  question: Question
  computerOpen: boolean
  busy: boolean
  onOpen: () => void
  onAnswer: (completed: boolean) => void
}) {
  const t = useT()
  const title = t('Bot 请求你操作电脑')
  const pending = question.status === 'pending'
  return <section aria-label={title} aria-busy={busy} className="w-full max-w-lg space-y-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 text-[var(--app-foreground)]">
    <div className="flex items-start gap-2.5">
      <Monitor aria-hidden className="mt-0.5 size-[18px] shrink-0 text-[var(--app-muted)]" />
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {question.message ? <p className="mt-1 whitespace-pre-wrap break-words text-sm">{question.message}</p> : null}
      </div>
      <span className="shrink-0 text-xs text-[var(--app-muted)]">{pending ? t('等待你操作') : t('已处理')}</span>
    </div>
    {pending ? <div className="flex flex-wrap gap-2">
      {computerOpen
        ? <Button size="sm" disabled={busy} type="button" onClick={() => onAnswer(true)}>{t('交还给 Bot')}</Button>
        : <Button size="sm" disabled={busy} type="button" onClick={onOpen}>{t('接管电脑')}</Button>}
      <Button size="sm" variant="ghost" disabled={busy} type="button" onClick={() => onAnswer(false)}>{t('跳过此步骤')}</Button>
    </div> : null}
  </section>
}

export function BotVaultLoginCard({ question, onResolve, onSave }: { question: Question; onResolve: Resolve; onSave: SaveLogin }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [result, setResult] = useState<{ resumed: boolean } | null>(null)
  const inFlight = useRef(false)
  const pending = question.status === 'pending'

  async function finish(action: () => Promise<void>) {
    if (!pending || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(false)
    try { await action() } catch { setError(true) } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    void finish(async () => {
      const saved = await onSave(question.id, String(values.get('login') ?? ''), String(values.get('secret') ?? ''))
      form.reset()
      setResult(saved)
    })
  }

  return (
    <section aria-label={question.title} aria-busy={busy} className="w-full max-w-lg rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 text-[var(--app-foreground)]">
      <header className="flex items-start gap-2.5">
        <LockKeyhole className="mt-0.5 shrink-0 text-[var(--app-muted)]" size={18} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{t('保存网站登录凭据')}</p>
          <p className="mt-1 break-words text-sm">{question.title}</p>
          <p className="break-all text-xs text-[var(--app-muted)]" dir="ltr">{question.vaultOrigin}</p>
        </div>
        {!pending && !result && <span className="text-xs text-[var(--app-muted)]">{t('已处理')}</span>}
      </header>
      {pending && <form className="mt-4 grid gap-3" onSubmit={submit} autoComplete="off">
        <p className="text-xs text-[var(--app-muted)]">{t('密码只会保存到你的保险柜。')}</p>
        <label className="grid gap-1.5 text-sm">{t('用户名')}<Input name="login" autoComplete="off" disabled={busy} maxLength={256} /></label>
        <label className="grid gap-1.5 text-sm">{t('密码')}<Input name="secret" type="password" autoComplete="new-password" disabled={busy} maxLength={4096} required /></label>
        {error && <p role="alert" className="text-xs text-[var(--app-danger)]">{t('无法保存凭据，请重试。')}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={busy} type="button" onClick={() => void finish(() => onResolve(question.id, false))}>{t('跳过')}</Button>
          <Button size="sm" type="submit" disabled={busy}>{t('保存到保险柜')}</Button>
        </div>
      </form>}
      {result && <p role="status" className="mt-3 text-xs text-[var(--app-muted)]">{t(result.resumed ? '凭据已保存到保险柜。' : '凭据已保存，Bot 的等待已结束。')}</p>}
    </section>
  )
}

export function BotInteractionCard({ question, onResolve }: { question: Question; onResolve: Resolve }) {
  const t = useT()
  const [draft, setDraft] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const pending = question.status === 'pending'
  const approval = question.inputKind === 'confirm' || question.inputKind === undefined
  const fieldControl = (id: string, value: string) => setValues(current => ({ ...current, [id]: value }))

  async function resolve(approved: boolean, value?: string) {
    if (!pending || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      await onResolve(question.id, approved, value)
      setDraft('')
      setValues({})
    } catch {
      setError(t('操作失败，请重试'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = question.inputKind === 'form' ? JSON.stringify(values)
      : question.inputKind === 'input' || question.inputKind === 'editor' ? draft : undefined
    void resolve(true, value)
  }

  return (
    <section aria-busy={busy} aria-label={question.title} className="w-full max-w-lg rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 text-[var(--app-foreground)]">
      <header className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0 text-[var(--app-muted)]" aria-hidden="true">
          {question.inputKind === 'form' ? <ListChecks size={18} /> : <CircleHelp size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold">{question.title}</p>
          {question.message && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--app-muted)]">{question.message}</p>}
        </div>
        {!pending && <span className="shrink-0 text-xs text-[var(--app-muted)]">{t('已处理')}</span>}
      </header>
      {pending && <form className="mt-4 grid gap-3" onSubmit={submit}>
        {question.inputKind === 'select' && <div className="flex flex-wrap gap-2">
          {question.options?.map(option => <Button key={option} disabled={busy} onClick={() => void resolve(true, option)} type="button" size="sm" variant="outline" className="max-w-full whitespace-normal text-left">{option}</Button>)}
        </div>}
        {question.inputKind === 'input' && <Input aria-label={question.title} disabled={busy} value={draft} maxLength={1000} onChange={event => setDraft(event.target.value)} placeholder={question.placeholder ?? t('输入内容')} />}
        {question.inputKind === 'editor' && <textarea aria-label={question.title} className={control} disabled={busy} value={draft} rows={3} maxLength={4000} onChange={event => setDraft(event.target.value)} placeholder={question.placeholder ?? t('输入内容')} />}
        {question.fields?.map(field => <label key={field.id} className="grid gap-1.5 text-sm font-medium">
          <span>{field.label}{field.required && <span aria-hidden="true"> *</span>}</span>
          {field.kind === 'select' ? <select className={control} disabled={busy} required={field.required} value={values[field.id] ?? ''} onChange={event => fieldControl(field.id, event.target.value)}>
            <option value="">{field.placeholder ?? t('请选择')}</option>
            {field.options?.map(option => <option key={option} value={option}>{option}</option>)}
          </select> : field.kind === 'textarea' ? <textarea className={control} disabled={busy} required={field.required} rows={3} maxLength={4000} value={values[field.id] ?? ''} onChange={event => fieldControl(field.id, event.target.value)} placeholder={field.placeholder} />
            : <Input disabled={busy} required={field.required} maxLength={1000} value={values[field.id] ?? ''} onChange={event => fieldControl(field.id, event.target.value)} placeholder={field.placeholder} />}
        </label>)}
        {error && <p role="alert" className="text-xs text-[var(--app-danger)]">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={() => void resolve(false)} type="button" size="sm" variant="ghost">{approval ? t('拒绝') : t('跳过')}</Button>
          {question.inputKind !== 'select' && <Button disabled={busy} type="submit" size="sm">{busy ? t('处理中') : approval ? t('允许') : t('提交')}</Button>}
        </div>
      </form>}
    </section>
  )
}
