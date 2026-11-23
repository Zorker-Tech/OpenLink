import type { BotWorkflow } from './bot-workflows.ts'

export type WorkspaceSkillAction =
  | { action: 'list' }
  | { action: 'publish'; id: string }
  | { action: 'preview'; id: string }
  | { action: 'withdraw'; id: string }
  | { action: 'install'; id: string; version: string }

export type WorkspaceSkill = {
  id: string
  name: string
  description: string
  author: string
  version: string
  localVersion: string | null
  owned: boolean
}

export type WorkspaceSkillResult =
  | { status: 'ok'; skills: WorkspaceSkill[]; instructions?: string; privateSkills?: BotWorkflow[] }
  | { status: 'invalid' | 'not-found' | 'forbidden' | 'limit' | 'conflict' }

export function parseWorkspaceSkillAction(value: unknown): WorkspaceSkillAction | null {
  if (!value || typeof value !== 'object') return null
  const { action, id, version } = value as Record<string, unknown>
  if (action === 'list') return { action }
  if (typeof id !== 'string') return null
  if (action === 'publish') return /^[a-z0-9][a-z0-9-]{0,127}$/.test(id) ? { action, id } : null
  if (!/^[a-f0-9]{32}$/.test(id)) return null
  if (action === 'install') return typeof version === 'string' && /^[a-f0-9]{32}$/.test(version) ? { action, id, version } : null
  return action === 'preview' || action === 'withdraw' ? { action, id } : null
}

export function workspaceSkillSource(source: string | null | undefined): { id: string; version: string } | null {
  const match = source?.match(/^workspace-skill:([a-f0-9]{32}):([a-f0-9]{32})$/)
  return match ? { id: match[1]!, version: match[2]! } : null
}
