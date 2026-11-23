import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WORKFLOW_INJECTED_BODY_LIMIT } from '../../shared/bot-workflows.ts'
import { workspaceSkillSource, type WorkspaceSkillAction, type WorkspaceSkillResult } from '../../shared/workspace-skills.ts'
import { BotWorkflowStore } from '../workflows/bot-workflow-store.ts'

export type WorkspaceSkillActor = { userId: string; workspaceId: string; agentId: string; botName: string }

type PublishedSkill = {
  id: string; owner: string; name: string; description: string; body: string; author: string; version: string
}

function digest(fields: string[]): string {
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 32)
}

export class BotWorkspaceSkills {
  constructor(private readonly root: string, private readonly agents: string) {}

  apply(actor: WorkspaceSkillActor, input: WorkspaceSkillAction): WorkspaceSkillResult {
    const directory = join(this.root, actor.workspaceId)
    const store = new BotWorkflowStore(join(this.agents, actor.agentId), 'skills')
    switch (input.action) {
      case 'publish': {
        const record = store.get(input.id)
        if (!record) return { status: 'not-found' }
        if (record.sourceRef || !record.description || record.body.length > WORKFLOW_INJECTED_BODY_LIMIT) return { status: 'invalid' }
        const id = digest([actor.workspaceId, actor.userId, actor.agentId, record.id])
        const { name, description, body } = record
        const skill: PublishedSkill = { id, owner: actor.userId, name, description, body, author: actor.botName, version: digest([name, description, body]) }
        this.write(directory, skill)
        break
      }
      case 'preview':
      case 'install':
      case 'withdraw': {
        const skill = this.read(directory, input.id)
        if (!skill) return { status: 'not-found' }
        if (input.action === 'preview') return { status: 'ok', skills: this.list(directory, actor, store), instructions: skill.body }
        if (input.action === 'withdraw') {
          if (skill.owner !== actor.userId) return { status: 'forbidden' }
          rmSync(join(directory, `${skill.id}.json`))
          break
        }
        if (input.version !== skill.version) return { status: 'conflict' }
        const { name, description, body } = skill
        const result = store.installWorkspaceSkill(skill.id, skill.version, { name, description, body })
        if (result.status !== 'ok') return { status: result.status === 'limit' ? 'limit' : 'invalid' }
        return { status: 'ok', skills: this.list(directory, actor, store), privateSkills: result.workflows }
      }
    }
    return { status: 'ok', skills: this.list(directory, actor, store) }
  }

  private list(directory: string, actor: WorkspaceSkillActor, store: BotWorkflowStore) {
    let names: string[]
    try {
      names = readdirSync(directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const installed = new Map<string, string>()
    for (const { sourceRef } of store.list()) {
      const source = workspaceSkillSource(sourceRef)
      if (source) installed.set(source.id, source.version)
    }
    return names.filter(name => /^[a-f0-9]{32}\.json$/.test(name)).flatMap(name => {
      const skill = this.read(directory, name.slice(0, -5))
      if (!skill) return []
      const { id, name: title, description, author, version, owner } = skill
      return [{ id, name: title, description, author, version, owned: owner === actor.userId, localVersion: installed.get(id) ?? null }]
    }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  }

  private read(directory: string, id: string): PublishedSkill | null {
    try {
      const value = JSON.parse(readFileSync(join(directory, `${id}.json`), 'utf8')) as Partial<PublishedSkill> | null
      if (value?.id !== id || typeof value.owner !== 'string' || typeof value.name !== 'string' ||
          typeof value.description !== 'string' || typeof value.body !== 'string' || typeof value.author !== 'string' ||
          typeof value.version !== 'string' || !/^[a-f0-9]{32}$/.test(value.version)) return null
      return { id, owner: value.owner, name: value.name, description: value.description, body: value.body, author: value.author, version: value.version }
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  private write(directory: string, skill: PublishedSkill) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const temporary = join(directory, `.${randomUUID()}.tmp`)
    try {
      writeFileSync(temporary, JSON.stringify(skill), { mode: 0o600 })
      renameSync(temporary, join(directory, `${skill.id}.json`))
    } finally {
      rmSync(temporary, { force: true })
    }
  }
}
