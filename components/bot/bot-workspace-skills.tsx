'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'
import type { BotWorkflow } from '@/services/work-host/source/shared/bot-workflows'
import { workspaceSkillSource, type WorkspaceSkill, type WorkspaceSkillAction, type WorkspaceSkillResult } from '@/services/work-host/source/shared/workspace-skills'

export function BotWorkspaceSkillCatalog({ botId, localSkills, onInstall }: {
  botId: string
  localSkills: BotWorkflow[]
  onInstall: (skills: BotWorkflow[]) => void
}) {
  const t = useT()
  const url = `/api/bots/${encodeURIComponent(botId)}/skills/shared`
  const [open, setOpen] = useState(false)
  const [skills, setSkills] = useState<WorkspaceSkill[] | null>(null)
  const [source, setSource] = useState('')
  const [preview, setPreview] = useState<{ skill: WorkspaceSkill; instructions: string } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const pending = useRef(false)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void fetch(url, { signal: controller.signal }).then(async response => {
      const result = await response.json() as WorkspaceSkillResult
      if (!response.ok || result.status !== 'ok') throw new Error('The workspace skill catalog is unavailable')
      if (!controller.signal.aborted) setSkills(result.skills)
    }).catch(() => {
      if (!controller.signal.aborted) setError('unavailable')
    })
    return () => controller.abort()
  }, [open, refresh, url])

  async function act(input: Exclude<WorkspaceSkillAction, { action: 'list' }>) {
    if (pending.current) return
    pending.current = true
    setError('')
    setNotice(false)
    setBusy(true)
    try {
      const response = input.action === 'preview'
        ? await fetch(`${url}?${new URLSearchParams({ preview: input.id })}`)
        : await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
      const result = await response.json() as WorkspaceSkillResult
      if (!response.ok || result.status !== 'ok') {
        setError(result.status)
        if (result.status === 'conflict' || result.status === 'not-found') {
          setPreview(null)
          setRefresh(value => value + 1)
        }
        return
      }
      setSkills(result.skills)
      if (input.action === 'preview') {
        const skill = result.skills.find(skill => skill.id === input.id)
        if (skill && result.instructions !== undefined) setPreview({ skill, instructions: result.instructions })
        else setError('unavailable')
      } else {
        if (result.privateSkills) onInstall(result.privateSkills)
        setPreview(null)
        setNotice(true)
      }
    } catch {
      setError('unavailable')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const publishable = localSkills.filter(skill => !skill.sourceRef && skill.description.trim())
  const selectedSource = publishable.some(skill => skill.id === source) ? source : ''
  const localVersions = new Map(localSkills.flatMap(skill => {
    const ref = workspaceSkillSource(skill.sourceRef)
    return ref ? [[ref.id, ref.version] as const] : []
  }))
  const label = (skill: WorkspaceSkill) => {
    const local = localVersions.get(skill.id)
    return local === skill.version ? t('已安装') : local ? t('有可用更新') : t('预览技能')
  }

  return <details className="mt-3 rounded-lg border border-[var(--app-control-border)]" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer px-2.5 py-2 text-sm font-medium">{t('工作区技能库')}</summary>
    {open ? <div className="space-y-2 px-2.5 pb-2.5">
      {skills === null && !error ? <p role="status" className="text-xs text-[var(--app-muted)]">{t('正在加载技能…')}</p> : null}
      {preview ? <div className="space-y-2 rounded-lg border border-[var(--app-control-border)] p-2.5">
        <h3 className="break-words text-sm font-medium">{preview.skill.name}</h3>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{preview.instructions}</pre>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" disabled={busy || localVersions.get(preview.skill.id) === preview.skill.version} type="button" onClick={() => {
            void act({ action: 'install', id: preview.skill.id, version: preview.skill.version })
          }}>{localVersions.has(preview.skill.id) ? t('同步版本') : t('添加到 Bot')}</Button>
          <Button size="sm" variant="ghost" disabled={busy} type="button" onClick={() => setPreview(null)}>{t('返回')}</Button>
        </div>
      </div> : skills ? <>
        {publishable.length ? <div className="flex flex-wrap items-center gap-1">
          <select aria-label={t('选择要发布的技能')} className="min-w-0 flex-1 basis-28 rounded-lg border border-[var(--app-control-border)] bg-[var(--app-background)] p-1.5 text-xs" disabled={busy} value={selectedSource} onChange={event => setSource(event.target.value)}>
            <option value="">{t('选择要发布的技能')}</option>
            {publishable.map(skill => <option value={skill.id} key={skill.id}>{skill.name}</option>)}
          </select>
          <Button size="sm" variant="outline" disabled={busy || !selectedSource} type="button" onClick={() => {
            if (window.confirm(t('发布后，当前工作区成员可以查看此技能的指令。'))) void act({ action: 'publish', id: selectedSource })
          }}>{t('发布版本')}</Button>
        </div> : <p className="text-xs text-[var(--app-muted)]">{t('添加带描述的本地技能后即可发布。')}</p>}
        {skills.length ? <ul className="divide-y divide-[var(--app-border)]">
          {skills.map(skill => <li className="space-y-1 py-2" key={skill.id}>
            <p className="break-words text-sm font-medium">{skill.name}</p>
            <p className="break-words text-xs text-[var(--app-muted)]">{skill.description}</p>
            <div className="flex flex-wrap items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-xs text-[var(--app-muted)]">{skill.author}</span>
              <Button size="sm" variant="outline" disabled={busy} type="button" onClick={() => { void act({ action: 'preview', id: skill.id }) }}>{label(skill)}</Button>
              {skill.owned ? <Button size="sm" variant="ghost" disabled={busy} type="button" onClick={() => {
                if (window.confirm(t('撤回这个技能的发布？'))) void act({ action: 'withdraw', id: skill.id })
              }}>{t('撤回发布')}</Button> : null}
            </div>
          </li>)}
        </ul> : <p className="text-xs text-[var(--app-muted)]">{t('暂无已发布技能')}</p>}
      </> : null}
      {error ? <div className="flex items-center gap-1">
        <p className="text-xs text-[var(--app-danger)]" role="alert">{error === 'conflict' ? t('技能版本已变化，请重新预览。') : t('暂时无法访问或更新工作区技能。')}</p>
        <Button size="sm" variant="ghost" disabled={busy} type="button" onClick={() => { setError(''); setRefresh(value => value + 1) }}>{t('重试')}</Button>
      </div> : null}
      {notice ? <p role="status" className="text-xs text-[var(--app-muted)]">{t('已保存')}</p> : null}
    </div> : null}
  </details>
}
