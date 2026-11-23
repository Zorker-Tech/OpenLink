'use client'

import { CircleHelp, ListChecks } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import type { ConfirmationEntry } from '@zorker/bot-demo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/client'

type Question = ConfirmationEntry['confirmation']
type Resolve = (id: string, approved: boolean, value?: string) => Promise<void>

const control = 'w-full rounded-md border border-[var(--app-control-border)] bg-[var(--app-background)] px-3 py-2 text-sm'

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
