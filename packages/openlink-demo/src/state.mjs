import { scenario, replay } from './contract.mjs'

export function createDemoState(mode = 'local') {
  const data = structuredClone(scenario)
  const workspace = data.workspaces.personal
  return {
    data, mode, step: mode === 'cloud' ? 'cloud-login' : replay.start, phase: 'anonymous',
    email: data.account.email, nickname: data.account.nickname, organization: null,
    workspace, connection: 'disconnected', cloudProjectId: null, theme: 'system',
    chats: data.chats.map((chat, index) => ({ ...chat, workspaceId: workspace.id, events: index === 0 ? data.timeline : [
      { type: 'message.user', messageId: 'brief-request', text: chat.prompt },
      { type: 'message.completed', messageId: 'brief-response', text: 'A focused two-hour workshop for the Atelier design team.' },
    ], queue: [] })),
    projects: data.projects.map((project) => ({ ...project, workspace_id: workspace.id })),
    uploads: new Map(), annotations: [],
  }
}

export function demoPath(state, path) {
  return path.replaceAll('{workspace}', state.workspace.slug)
    .replaceAll('{user}', state.data.account.id).replaceAll('{chat}', state.chats[0]?.id ?? '')
}

export function prepareStep(state, id) {
  const step = replay.steps.find((item) => item.id === id)
  if (!step) return null
  Object.assign(state, {
    step: id, mode: step.mode ?? 'local', phase: step.seed,
    connection: step.connection ?? 'disconnected', cloudProjectId: null,
  })
  return demoPath(state, step.path)
}

export function appEntry(state) {
  if (state.phase === 'setup') return '/'
  if (state.phase === 'anonymous') return '/login?next=%2Fapp'
  if (state.phase === 'confirmation') return '/register?next=%2Fapp&demo_confirmation=1'
  if (state.phase === 'nickname') return '/app/onboarding'
  if (state.phase === 'project') return '/app/onboarding?step=project'
  if (state.phase === 'organization') return '/app/onboarding?step=organization'
  return demoPath(state, '/app/{workspace}')
}

export function projectSummary(state, project) {
  return {
    ...state.data.projectDefaults, created_by: state.data.account.id,
    created_at: state.data.createdAt, updated_at: state.data.createdAt, ...project,
  }
}

export function chatSummary(state, chat) {
  const project = state.projects.find((item) => item.workspace_id === chat.workspaceId && item.slug === chat.project)
  return {
    id: chat.id, userId: state.data.account.id, title: chat.title, updatedAt: chat.updatedAt ?? state.data.createdAt,
    projectId: project?.id, projectName: project?.name, projectIsDefault: project?.is_default === true,
    agent: chat.agent ?? 'codex', labels: chat.labels ?? [], runStatus: chat.runStatus ?? 'idle',
  }
}

export function chatEvents(state, chat, since = -1) {
  return chat.events.flatMap((event, sequence) => sequence < since ? [] : [{
    version: 1, id: `${chat.id}:${sequence}`, sequence,
    sessionId: chat.id, source: 'demo', timestamp: state.data.createdAt, ...event,
  }])
}

export function identity(state) {
  const { workspace, data } = state
  return {
    activeWorkspace: workspace, avatarUrl: null, nickname: state.nickname, email: state.email,
    personalWorkspace: data.workspaces.personal, organizations: state.organization ? [{
      id: state.organization.organizationId, name: state.organization.name,
      slug: state.organization.slug, workspaceSlug: state.organization.slug, role: 'owner',
    }] : [],
  }
}
