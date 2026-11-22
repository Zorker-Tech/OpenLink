import { randomUUID } from 'node:crypto'
import { appEntry, projectSummary } from './state.mjs'

const success = { ok: true }
const slugify = (value) => String(value).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function finishOrganization(state, name) {
  if (name) {
    state.organization = { ...state.data.workspaces.organization, name }
    state.workspace = state.organization
    if (!state.projects.some(({ workspace_id }) => workspace_id === state.workspace.id)) {
      state.projects.push({ ...state.data.projects[0], id: randomUUID(), workspace_id: state.workspace.id })
    }
  }
  state.phase = 'ready'
  state.step = 'workspace'
  return { redirect: appEntry(state) }
}

function updateProvider(items, input, fields) {
  const id = input.providerId
  if (typeof id !== 'string' || !id) return null
  const index = items.findIndex((item) => item.providerId === id)
  const item = { ...(items[index] ?? { providerId: id, enabled: true }), ...fields }
  if (index < 0) items.push(item)
  else items[index] = item
  return item
}

export function performAction(state, name, input) {
  const data = state.data
  const value = input && typeof input === 'object' ? input : {}
  if (name === 'onboarding.saveNickname' && state.phase === 'nickname') {
    const nickname = String(value.nickname ?? '').trim()
    if (!nickname || nickname.length > 64) return { result: { error: '请输入 1–64 个字符的昵称。' } }
    state.nickname = nickname
    state.phase = state.mode === 'cloud' ? 'project' : 'organization'
    state.step = state.mode === 'cloud' ? 'cloud-connect' : 'organization'
    return { redirect: appEntry(state) }
  }
  if (name === 'organization.create' || name === 'organization.join' || name === 'organization.skip') {
    if (!['organization', 'ready'].includes(state.phase)) return null
    if (name === 'organization.skip') return finishOrganization(state)
    if (name === 'organization.join') {
      if (String(value.joinCode ?? '').trim().toUpperCase() !== data.account.inviteCode) return { result: { error: '邀请码无效。' } }
      return finishOrganization(state, data.workspaces.organization.name)
    }
    const title = String(value.organizationName ?? '').trim()
    return title ? finishOrganization(state, title) : { result: { error: '请输入组织名称。' } }
  }
  if (name === 'onboarding.selectCloudProject' && state.phase === 'project') {
    const project = data.cloud.projects.find(({ id }) => id === value.platformProjectRef)
    if (!project || state.connection !== 'active' || value.connectionId !== data.cloud.connection.id) {
      return { result: { error: '请选择一个可访问的项目。' } }
    }
    state.cloudProjectId = project.id
    return finishOrganization(state)
  }
  if (state.phase !== 'ready') return null

  const id = typeof input === 'string' ? input : value.sessionId ?? value.id
  const chat = state.chats.find((item) => item.id === id)
  const workspace = [state.workspace, data.workspaces.personal, state.organization].find((item) => item?.slug === value.workspaceSlug) ?? state.workspace
  const project = state.projects.find((item) => item.workspace_id === workspace.id && (value.projectId ? value.projectId === item.id : item.is_default))
  let result

  switch (name) {
    case 'chat.create': {
      if (!project) return { result: { id: null, path: null, fallback: false, error: 'PROJECT_NOT_FOUND' } }
      const chatId = randomUUID()
      const prompt = String(value.prompt ?? '')
      const title = prompt.trim().slice(0, 70) || 'New Chat'
      state.chats.unshift({ id: chatId, workspaceId: workspace.id, project: project.slug, title, prompt, queue: [], events: [], agent: value.agent })
      const path = `/${data.account.id}/chat/${chatId}${prompt ? '?run=1' : ''}`
      return { result: { id: chatId, path, fallback: false } }
    }
    case 'chat.updateTitle':
      if (!chat) return { result: { ok: false, error: 'SESSION_NOT_FOUND' } }
      chat.title = String(value.title ?? '').trim() || chat.title
      return { result: { ...success, title: chat.title } }
    case 'chat.delete':
      state.chats = state.chats.filter((item) => item.id !== id)
      return { result: { ...success, error: null } }
    case 'chat.listPendingAccessWrites':
      return { result: { confirmations: chat?.accessWrites ?? [], error: null } }
    case 'chat.approveAccessWrite':
      if (chat) chat.accessWrites = (chat.accessWrites ?? []).filter((item) => item.id !== value.confirmationId)
      return { result: { ...success, error: null } }
    case 'projects.create': {
      const slug = slugify(value.name)
      if (!slug || state.projects.some((item) => item.workspace_id === workspace.id && item.slug === slug)) return { result: { project: null, error: '请输入不同的项目名称。' } }
      const item = {
        id: randomUUID(), workspace_id: workspace.id, name: value.name, slug, is_default: false,
        description: String(value.description ?? ''), kind: value.kind === 'research' ? 'research' : 'code',
        source_type: value.sourceType ?? 'blank', source_url: value.sourceUrl ?? null,
        disk_mode: value.diskMode ?? 'thin', execution_mode: value.executionMode ?? 'local',
      }
      state.projects.unshift(item)
      return { result: { project: projectSummary(state, item), error: null } }
    }
    case 'settings.savePreferences':
      for (const key of Object.keys(data.preferences)) {
        if (typeof value[key] === 'string') data.preferences[key] = value[key]
      }
      return { result: success, locale: data.preferences.locale }
    case 'settings.saveProvider':
    case 'settings.toggleProvider': {
      const { enabled, isDefault, baseUrl, defaultModelId, enabledModelIds, modelParams } = value
      const fields = Object.fromEntries(Object.entries({ enabled, isDefault, baseUrl, defaultModelId, enabledModelIds, modelParams }).filter(([, item]) => item !== undefined))
      if (value.apiKey) Object.assign(fields, { hasApiKey: true, apiKeyHint: 'demo' })
      const configuration = updateProvider(data.providers, value, fields)
      return { result: configuration ? { ...success, configuration } : { ok: false, error: 'INVALID_PROVIDER' } }
    }
    case 'settings.saveEmbeddingProvider': {
      const configuration = updateProvider(data.embeddings, value, {
        enabled: value.enabled ?? true, isDefault: value.isDefault, modelId: value.defaultModelId,
        defaultModelId: value.defaultModelId, vectorDimension: value.vectorDimension, protocol: value.protocol, baseUrl: value.baseUrl,
        hasApiKey: Boolean(value.apiKey), apiKeyHint: value.apiKey ? 'demo' : null,
      })
      return { result: configuration ? { ...success, configuration } : { ok: false, error: 'INVALID_PROVIDER' } }
    }
    case 'settings.checkProvider':
      break
    case 'settings.fetchProviderModels':
      return { result: { ...success, models: data.models.map(({ modelId, modelName }) => ({ id: modelId, name: modelName })) } }
    case 'skills.create': {
      const skill = { id: randomUUID(), name: String(value.name ?? '').trim(), description: value.description ?? '', files: [], enabled: true, source: 'user' }
      if (!skill.name) return { result: { ok: false, error: 'INVALID_SKILL' } }
      data.skills.unshift(skill)
      return { result: { ...success, skill, path: '/settings/skills/' + skill.id } }
    }
    case 'skills.save': {
      const skill = data.skills.find((item) => item.id === (value.skillId ?? id))
      if (!skill) return { result: { ok: false, error: 'SKILL_NOT_FOUND' } }
      for (const key of ['name', 'description', 'content', 'instructions', 'files', 'enabled']) {
        if (value[key] !== undefined) skill[key] = value[key]
      }
      break
    }
    case 'skills.delete':
      data.skills = data.skills.filter((item) => item.id !== id)
      result = { ...success, path: '/settings/skills' }
      break
    default:
      return null
  }
  return { result: result ?? success }
}
