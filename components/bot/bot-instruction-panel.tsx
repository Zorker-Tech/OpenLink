'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { BotWorkspaceSkillCatalog } from '@/components/bot/bot-workspace-skills'
import { useT } from '@/lib/i18n/client'
import {
  WORKFLOW_INJECTED_BODY_LIMIT, WORKFLOW_MAX_DESCRIPTION_LENGTH, WORKFLOW_MAX_NAME_LENGTH,
  type BotRuntimeSkillsResult, type BotWorkflow, type BotWorkflowAction, type BotWorkflowResult,
} from '@/services/work-host/source/shared/bot-workflows'
import { workspaceSkillSource } from '@/services/work-host/source/shared/workspace-skills'

type Editor =
  | { mode: 'edit'; id?: string; name: string; description: string; body: string; sourceRef?: string | null }
  | { mode: 'text' | 'url'; value: string }

const field = 'w-full rounded-lg border border-[var(--app-control-border)] bg-[var(--app-background)] px-2.5 py-2 text-sm'
const emptyEditor: Editor = { mode: 'edit', name: '', description: '', body: '' }

export function BotInstructionPanel({ botId, library }: { botId: string; library: 'skills' | 'workflows' }) {
  const t = useT()
  const isSkills = library === 'skills'
  const url = `/api/bots/${encodeURIComponent(botId)}/${library}`
  const [workflows, setWorkflows] = useState<BotWorkflow[] | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const pending = useRef(false)
  const runNonces = useRef(new Map<string, string>())

  useEffect(() => {
    const controller = new AbortController()
    void fetch(url, { signal: controller.signal }).then(async response => {
      const result = await response.json() as BotWorkflowResult
      if (!response.ok || result.status !== 'ok') throw new Error('Workflows unavailable')
      if (!controller.signal.aborted) setWorkflows(result.workflows)
    }).catch(() => {
      if (!controller.signal.aborted) setError('unavailable')
    })
    return () => controller.abort()
  }, [url, refresh])

  async function update(input: BotWorkflowAction) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      })
      const result = await response.json() as BotWorkflowResult | { status: 'unavailable' }
      if (input.action === 'run' && response.status < 500) runNonces.current.delete(input.id)
      if (!response.ok) {
        setError(result.status)
        return
      }
      if (result.status === 'ok') {
        setWorkflows(result.workflows)
        setEditor(null)
      } else if (result.status === 'accepted') {
        setNotice('queued')
      }
    } catch {
      setError('unavailable')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function run(id: string) {
    const nonce = runNonces.current.get(id) ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
    runNonces.current.set(id, nonce)
    void update({ action: 'run', id, nonce })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editor || installed) return
    if (editor.mode === 'edit') {
      const { id, name, description, body } = editor
      const fields = { name, description, body }
      void update(id ? { action: 'update', id, ...fields } : { action: 'create', ...fields })
    } else if (editor.mode === 'text') {
      void update({ action: 'import-text', markdown: editor.value })
    } else {
      void update({ action: 'import-url', url: editor.value.trim() })
    }
  }

  function open(next: Editor) {
    setError('')
    setNotice('')
    setEditor(next)
  }

  const errorText = isSkills ? (error === 'invalid' ? t('请检查技能内容或链接。') : t('暂时无法修改或访问技能。'))
    : error === 'invalid' ? t('请检查工作流内容或链接。')
    : error === 'disabled' ? t('运行前请先启用工作流。')
      : error === 'limit' ? t('已达到工作流数量上限。')
        : error === 'not-found' ? t('找不到工作流。')
          : t('暂时无法访问工作流。')
  const installed = editor?.mode === 'edit' && workspaceSkillSource(editor.sourceRef) !== null

  return <div className="space-y-2">
    {workflows && !editor ? <>
      <div className="flex flex-wrap gap-1">
        <Button disabled={busy} variant="outline" size="sm" type="button" onClick={() => open(emptyEditor)}>{isSkills ? t('新建技能') : t('新建工作流')}</Button>
        <Button disabled={busy} variant="ghost" size="sm" type="button" onClick={() => open({ mode: 'text', value: '' })}>{t('导入 Markdown')}</Button>
        <Button disabled={busy} variant="ghost" size="sm" type="button" onClick={() => open({ mode: 'url', value: '' })}>{t('导入链接')}</Button>
      </div>
      {workflows.length ? <ul className="divide-y divide-[var(--app-border)] rounded-lg border border-[var(--app-control-border)]">
        {workflows.map(workflow => <li className="flex flex-wrap items-center gap-x-2 px-2.5 py-1.5" key={workflow.id}>
          <button className="min-w-0 flex-1 basis-24 rounded-md py-1 text-left focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]" disabled={busy} type="button" onClick={() => open({ ...workflow, mode: 'edit' })}>
            <span className="block truncate text-sm font-medium">{workflow.name}</span>
            {workflow.description ? <span className="block truncate text-xs text-[var(--app-muted)]">{workflow.description}</span> : null}
          </button>
          <Button disabled={busy} variant="ghost" size="sm" type="button" onClick={() => { void update({ action: 'enable', id: workflow.id, enabled: !workflow.enabled }) }}>
            {workflow.enabled ? isSkills ? t('停用技能') : t('停用工作流') : isSkills ? t('启用技能') : t('启用工作流')}
          </Button>
          {isSkills ? null : <Button disabled={busy || !workflow.enabled} variant="outline" size="sm" type="button" onClick={() => run(workflow.id)}>{t('立即运行')}</Button>}
        </li>)}
      </ul> : <p className="px-0.5 py-1 text-xs text-[var(--app-muted)]">{isSkills ? t('暂无自定义技能') : t('暂无工作流')}</p>}
    </> : null}

    {editor ? <form className="space-y-2 rounded-lg border border-[var(--app-control-border)] p-2.5" onSubmit={submit}>
      <fieldset className="space-y-2" disabled={busy}>
        {editor.mode === 'edit' ? <>
          <label className="block space-y-1 text-xs">{t('名称')}
            <input className={field} maxLength={WORKFLOW_MAX_NAME_LENGTH} readOnly={installed} required value={editor.name} onChange={event => setEditor({ ...editor, name: event.target.value })} />
          </label>
          <label className="block space-y-1 text-xs">{t('Description')}
            <input className={field} maxLength={WORKFLOW_MAX_DESCRIPTION_LENGTH} readOnly={installed} value={editor.description} onChange={event => setEditor({ ...editor, description: event.target.value })} />
          </label>
          {editor.sourceRef ? <p className="break-all text-xs text-[var(--app-muted)]">{installed ? t('来自工作区技能库') : editor.sourceRef}</p> : null}
          <label className="block space-y-1 text-xs">{isSkills ? t('技能指令') : t('工作流指令')}
            <textarea className={field} maxLength={WORKFLOW_INJECTED_BODY_LIMIT} readOnly={installed} required rows={6} value={editor.body} onChange={event => setEditor({ ...editor, body: event.target.value })} />
          </label>
        </> : editor.mode === 'url' ? <label className="block space-y-1 text-xs">{isSkills ? t('技能链接') : t('工作流链接')}
          <input className={field} maxLength={2048} placeholder="https://" required type="url" value={editor.value} onChange={event => setEditor({ ...editor, value: event.target.value })} />
          <span className="block text-[var(--app-muted)]">{t('运行时，Bot 会从链接读取最新的指令。仅导入你信任的链接。')}</span>
        </label> : <label className="block space-y-1 text-xs">{isSkills ? t('技能 Markdown') : t('工作流 Markdown')}
          <textarea className={field} maxLength={12_000} required rows={6} value={editor.value} onChange={event => setEditor({ ...editor, value: event.target.value })} />
        </label>}
      </fieldset>
      <div className="flex flex-wrap gap-1">
        {installed ? null : <Button disabled={busy} type="submit" size="sm">{t('保存')}</Button>}
        <Button disabled={busy} variant="ghost" size="sm" type="button" onClick={() => { setEditor(null); setError('') }}>{t('取消')}</Button>
        {editor.mode === 'edit' && editor.id ? <Button disabled={busy} variant="ghost" size="sm" type="button" onClick={() => {
          if (editor.id && window.confirm(isSkills ? t('删除这个技能？') : t('删除这个工作流？'))) void update({ action: 'delete', id: editor.id })
        }}>{isSkills ? t('删除技能') : t('删除工作流')}</Button> : null}
      </div>
    </form> : null}

    {error ? <div className="flex items-center gap-2">
      <p className="text-xs text-[var(--app-danger)]" role="alert">{errorText}</p>
      {!workflows ? <Button size="sm" type="button" variant="ghost" onClick={() => { setError(''); setRefresh(current => current + 1) }}>{t('重试')}</Button> : null}
    </div> : null}
    {notice === 'queued' ? <p className="text-xs text-[var(--app-muted)]" role="status">{t('工作流已排队，结果会发到聊天。')}</p> : null}
    {!workflows && !error ? <p className="text-xs text-[var(--app-muted)]" role="status">{isSkills ? t('正在加载技能…') : t('正在加载工作流…')}</p> : null}
    {isSkills && workflows && !editor ? <BotWorkspaceSkillCatalog botId={botId} localSkills={workflows} onInstall={setWorkflows} /> : null}
  </div>
}

export function BotRuntimeSkillCatalog({ botId, onOpenComputer }: { botId: string; onOpenComputer: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [result, setResult] = useState<BotRuntimeSkillsResult | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void fetch(`/api/bots/${encodeURIComponent(botId)}/skills?view=runtime`, { signal: controller.signal }).then(async response => {
      const next = await response.json() as BotRuntimeSkillsResult
      if (!controller.signal.aborted) setResult(next)
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ status: 'unavailable' })
    })
    return () => controller.abort()
  }, [botId, open, refresh])

  const search = query.trim().toLowerCase()
  const skills = result?.status === 'ok' ? result.skills.filter(skill => `${skill.name}\n${skill.description}`.toLowerCase().includes(search)) : []
  return <details className="mt-3 rounded-lg border border-[var(--app-control-border)]" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer px-2.5 py-2 text-sm font-medium">{t('电脑中已加载的技能')}</summary>
    {open ? <div className="space-y-2 px-2.5 pb-2.5">
      {result === null ? <p className="text-xs text-[var(--app-muted)]" role="status">{t('正在加载技能…')}</p> : result.status === 'ok' ? <>
        <input aria-label={t('搜索技能')} className={field} placeholder={t('搜索技能')} value={query} onChange={event => setQuery(event.target.value)} />
        {skills.length ? <ul className="max-h-64 divide-y divide-[var(--app-border)] overflow-y-auto">
          {skills.map(skill => <li className="break-words py-2" key={skill.id}>
            <p className="text-sm font-medium">{skill.name}</p>
            <p className="text-xs text-[var(--app-muted)]">{skill.description}</p>
          </li>)}
        </ul> : <p className="text-xs text-[var(--app-muted)]">{t('没有匹配的技能')}</p>}
      </> : <div className="space-y-1">
        <p className="text-xs text-[var(--app-muted)]" role="status">{t('电脑技能目录暂不可用。')}</p>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" type="button" onClick={onOpenComputer}>{t('打开电脑')}</Button>
          <Button size="sm" variant="ghost" type="button" onClick={() => { setResult(null); setRefresh(value => value + 1) }}>{t('重试')}</Button>
        </div>
      </div>}
    </div> : null}
  </details>
}
