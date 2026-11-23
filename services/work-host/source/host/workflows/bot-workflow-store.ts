import { join } from 'node:path'
import { AgentWorkflowAccess } from '../agents/agent-workflow-enablement.ts'
import { GlobalWorkflowLibrary } from './workflow-library.ts'
import { workflowFromLibraryRecord } from './workflow-store-sources.ts'
import { deriveWorkflowNameFromUrl, liveWorkflowSpecFromSource, workflowSpecFromMarkdown, type WorkflowRecord, type WorkflowSpec } from '../../shared/workflow-model.ts'
import { WORKFLOW_INJECTED_BODY_LIMIT, type BotRuntimeSkill, type BotWorkflow, type BotWorkflowAction, type BotWorkflowResult } from '../../shared/bot-workflows.ts'
import { workspaceSkillSource } from '../../shared/workspace-skills.ts'

export class BotWorkflowStore {
  private readonly library: GlobalWorkflowLibrary
  private readonly access: AgentWorkflowAccess

  constructor(agentDirectory: string, library: 'workflows' | 'skills' = 'workflows') {
    const directory = join(agentDirectory, `bot-${library}`)
    this.library = new GlobalWorkflowLibrary(directory)
    this.access = new AgentWorkflowAccess(directory)
  }

  get(id: string): WorkflowRecord | null {
    const record = this.library.get(id)
    return record ? workflowFromLibraryRecord(record, this.access) : null
  }

  list(): BotWorkflow[] {
    return this.library.list().map(({ id, name, description, body, sourceRef }) => ({
      id, name, description, body, sourceRef, enabled: this.access.isWorkflowEnabled(id),
    }))
  }

  enabledSkills(): BotRuntimeSkill[] {
    return this.library.list().filter(skill => this.access.isWorkflowEnabled(skill.id))
      .map(({ id, name, description }) => ({ id, name, description }))
  }

  installWorkspaceSkill(id: string, version: string, skill: Pick<WorkflowSpec, 'name' | 'description' | 'body'>): BotWorkflowResult {
    const spec = { ...skill, trigger: null, sourceRef: `workspace-skill:${id}:${version}` }
    const installed = this.library.list().find(record => workspaceSkillSource(record.sourceRef)?.id === id)
    if (!installed) return this.create(spec)
    if (installed.sourceRef !== spec.sourceRef && !this.library.update(installed.id, spec)) return { status: 'invalid' }
    return { status: 'ok', workflows: this.list() }
  }

  change(input: Exclude<BotWorkflowAction, { action: 'run' }>): BotWorkflowResult {
    switch (input.action) {
      case 'create':
        return this.create({ ...input, trigger: null })
      case 'import-text': {
        const spec = workflowSpecFromMarkdown(input.markdown)
        if (!spec || spec.body.length > WORKFLOW_INJECTED_BODY_LIMIT) return { status: 'invalid' }
        return this.create({ ...spec, trigger: null, sourceRef: null })
      }
      case 'import-url':
        return this.create(liveWorkflowSpecFromSource({ name: deriveWorkflowNameFromUrl(input.url), source: input.url }))
      case 'update': {
        const record = this.get(input.id)
        if (!record) return { status: 'not-found' }
        if (workspaceSkillSource(record.sourceRef)) return { status: 'invalid' }
        if (!this.library.update(record.id, { ...input, trigger: null, sourceRef: record.sourceRef })) return { status: 'invalid' }
        break
      }
      case 'enable':
        if (!this.get(input.id)) return { status: 'not-found' }
        this.access.setWorkflowEnabled(input.id, input.enabled)
        break
      case 'delete':
        if (!this.library.remove(input.id)) return { status: 'not-found' }
        this.access.forgetWorkflow(input.id)
        break
    }
    return { status: 'ok', workflows: this.list() }
  }

  createWorkflow(spec: WorkflowSpec): { id: string; name: string } | null {
    const record = this.library.create(spec)
    if (!record) return null
    this.access.setWorkflowEnabled(record.id, true)
    return { id: record.id, name: record.name }
  }

  private create(spec: WorkflowSpec): BotWorkflowResult {
    if (!this.createWorkflow(spec)) return { status: 'limit' }
    return { status: 'ok', workflows: this.list() }
  }
}
