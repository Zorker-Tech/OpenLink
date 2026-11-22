import { appEntry, chatEvents, chatSummary, identity, projectSummary } from './state.mjs'
import { demoBots } from './bots.mjs'

export function bootstrap(state, path, search, reply, redirect, missing) {
  const [surface, first, second, third] = path
  if (surface === 'app-entry') return redirect(appEntry(state))
  if (surface === 'home') return reply({ user: null, composerContext: null, runtimeMode: state.mode, prompt: search.get('prompt') ?? '' })
  if (surface === 'onboarding') {
    if (['anonymous', 'confirmation', 'ready'].includes(state.phase)) return redirect(appEntry(state))
    return reply({
      prompt: search.get('prompt') ?? '', isCloud: state.mode === 'cloud',
      isCloudProjectStep: state.phase === 'project', isOrganizationStep: state.phase === 'organization',
      defaultNickname: state.nickname,
      cloudProjectSetup: {
        connectionId: state.connection === 'disconnected' ? null : state.data.cloud.connection.id,
        connectionState: state.connection, projects: state.connection === 'active' ? state.data.cloud.projects : [],
      },
    })
  }
  if (state.phase !== 'ready') return redirect(appEntry(state))

  if (surface === 'workspace') {
    const workspace = [state.data.workspaces.personal, state.organization].find((item) => item?.slug === first)
    if (!workspace) return missing()
    state.workspace = workspace
  }
  const user = identity(state)
  const scopedProjects = state.projects.filter(({ workspace_id }) => workspace_id === state.workspace.id).map((project) => projectSummary(state, project))
  const chatSessions = state.chats.filter(({ workspaceId }) => workspaceId === state.workspace.id).map((chat) => chatSummary(state, chat))
  const preferences = state.data.preferences
  const stamp = { createdAt: state.data.createdAt, updatedAt: state.data.createdAt }

  if (surface === 'workspace') {
    if (second === 'bots') {
      const bots = demoBots(state)
      const selected = bots.find(({ id }) => id === search.get('bot')) ?? bots[0]
      return reply({
        ...user, initialBot: selected ?? null, initialBots: bots, initialBotId: selected?.id,
        transcriptCacheKey: 'openlink:demo-bots:' + state.workspace.id,
        models: state.data.models, workspaceSlug: state.workspace.slug, workHostReady: true,
      })
    }
    if (second === 'projects') return reply({ ...user, projects: scopedProjects, chatSessions, canManageProjects: true })
    if (second === 'knowledge') return reply({ ...user, chatSessions, workspaceId: state.workspace.id, knowledgeEnabled: true, initialPath: (search.get('path') ?? '').split('/').filter(Boolean) })
    if (second) return missing()
    return reply({
      ...user, configuredModels: state.data.models, defaultProject: scopedProjects.find(({ is_default }) => is_default),
      chatSessions, projects: scopedProjects, initialProjectId: search.get('project') ?? undefined, initialPrompt: search.get('prompt') ?? '',
      runtimeMode: state.mode, workspaceSlug: state.workspace.slug, composerSkills: state.data.skills,
      customInstructions: preferences.customInstructions,
    })
  }

  if (surface === 'chat') {
    if (first !== state.data.account.id) return missing()
    const chat = state.chats.find(({ id }) => id === second)
    if (!chat) return missing()
    const project = state.projects.find((item) => item.workspace_id === chat.workspaceId && item.slug === chat.project)
    const common = { ...user, chatSessions, sessionId: chat.id, userId: first, projectName: project?.name, projectId: project?.id }
    if (third === 'data') return reply(common)
    return reply({
      ...common, configuredModels: state.data.models, initialEvents: chatEvents(state, chat), initialRun: null,
      initialPrompt: chat.prompt, sessionTitle: chat.title, workspaceId: chat.workspaceId,
      previewProjects: state.projects.filter((item) => item.workspace_id === chat.workspaceId && (item.kind ?? 'code') === 'code' && item.status !== 'archived').map(({ id, name }) => ({ id, name })),
      localRuntime: state.mode === 'local', autoStart: search.has('run') && chat.events.length === 0 && Boolean(chat.prompt), autoStartModel: null,
      thinkingVisibility: preferences.thinkingVisibility,
      composerResources: { agent: chat.agent ?? 'codex', skills: state.data.skills, customInstructions: preferences.customInstructions },
    })
  }

  if (surface === 'settings') {
    const shell = { ...user, preferences }
    if (!first) return reply({ shell, page: { preferences } })
    if (first === 'providers' || first === 'embeddings') {
      const { providers: configurations, embeddings: embeddingConfigurations, models } = state.data
      const configurationsForPage = first === 'providers' ? configurations : embeddingConfigurations
      return reply({ shell, page: {
        configurations, embeddingConfigurations, configuration: configurationsForPage.find((item) => item.providerId === second) ?? null,
        models: models.filter((item) => item.providerId === second), demoProviderId: second,
      } })
    }
    if (first === 'skills') {
      const skills = state.data.skills.map((item) => ({ ...stamp, ...item }))
      const currentSkill = skills.find(({ id }) => id === second)
      if (second && !currentSkill) return missing()
      return reply({ shell, page: { skills, currentSkill } })
    }
  }

  return missing()
}
