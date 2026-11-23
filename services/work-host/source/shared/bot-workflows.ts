import { WORKFLOW_INJECTED_BODY_LIMIT, WORKFLOW_MAX_DESCRIPTION_LENGTH, WORKFLOW_MAX_NAME_LENGTH } from './workflow-model-contracts.ts'

export { WORKFLOW_INJECTED_BODY_LIMIT, WORKFLOW_MAX_DESCRIPTION_LENGTH, WORKFLOW_MAX_NAME_LENGTH }

export type BotWorkflow = {
  id: string
  name: string
  description: string
  body: string
  sourceRef: string | null
  enabled: boolean
}

export type BotRuntimeSkill = { id: string; name: string; description: string }
export type BotRuntimeSkillsResult = { status: 'ok'; skills: BotRuntimeSkill[] } | { status: 'asleep' | 'unavailable' | 'invalid' }

export type BotWorkflowAction =
  | { action: 'list' }
  | ({ action: 'create' } & WorkflowFields)
  | ({ action: 'update'; id: string } & WorkflowFields)
  | { action: 'import-text'; markdown: string }
  | { action: 'import-url'; url: string }
  | { action: 'enable'; id: string; enabled: boolean }
  | { action: 'delete'; id: string }
  | { action: 'run'; id: string; nonce: string }

type WorkflowFields = { name: string; description: string; body: string }

export type BotWorkflowResult =
  | { status: 'ok'; workflows: BotWorkflow[] }
  | { status: 'accepted' }
  | { status: 'invalid' | 'not-found' | 'disabled' | 'limit' }

export function parseBotWorkflowAction(value: unknown): BotWorkflowAction | null {
  if (typeof value !== 'object' || value === null || !('action' in value)) return null
  const input = value as Record<string, unknown>
  const id = typeof input.id === 'string' && /^[a-z0-9][a-z0-9-]{0,127}$/.test(input.id) ? input.id : undefined
  switch (input.action) {
    case 'list': return { action: 'list' }
    case 'run': return id && typeof input.nonce === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(input.nonce)
      ? { action: 'run', id, nonce: input.nonce } : null
    case 'enable': return id && typeof input.enabled === 'boolean' ? { action: 'enable', id, enabled: input.enabled } : null
    case 'delete': return id ? { action: 'delete', id } : null
    case 'create':
    case 'update': {
      const { action, name, description, body } = input
      if (typeof name !== 'string' || !name.trim() || name.length > WORKFLOW_MAX_NAME_LENGTH
        || typeof description !== 'string' || description.length > WORKFLOW_MAX_DESCRIPTION_LENGTH
        || typeof body !== 'string' || !body.trim() || body.length > WORKFLOW_INJECTED_BODY_LIMIT) return null
      const fields = { name, description, body }
      return action === 'create' ? { action, ...fields } : id ? { action, id, ...fields } : null
    }
    case 'import-text': return typeof input.markdown === 'string' && input.markdown.trim() && input.markdown.length <= 12_000
      ? { action: 'import-text', markdown: input.markdown } : null
    case 'import-url': {
      if (typeof input.url !== 'string' || input.url.length > 2_048 || /[\s`\u0000-\u001f\u007f]/.test(input.url)) return null
      try {
        const url = new URL(input.url)
        return url.protocol === 'https:' && !url.username && !url.password ? { action: 'import-url', url: url.href } : null
      } catch {
        return null
      }
    }
    default: return null
  }
}
