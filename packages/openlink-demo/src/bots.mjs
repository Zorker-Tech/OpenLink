import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { desktopSessionUrl } from './transports.mjs'

function makeBot(state, input) {
  const { data, workspace } = state
  const id = input.id ?? randomUUID()
  const project = state.projects.find((item) => item.workspace_id === workspace.id && item.is_default)
  return {
    id, userId: data.account.id, workspaceId: workspace.id, projectId: project?.id ?? null,
    runtimeKey: 'bot-' + id, runtimeSessionId: null, runtimeStatus: 'ready', runtimeReady: true,
    runtimeReadyAt: data.createdAt, runtimeLastError: null, runtimeCheckedAt: data.createdAt,
    workAgentId: id, name: input.name, description: input.description ?? '', instructions: input.instructions ?? '',
    avatarShape: input.avatarShape ?? 'circle', avatarColor: input.avatarColor ?? 'green',
    modelId: input.modelId ?? 'gpt-5', providerId: input.providerId ?? 'openai',
    kind: input.kind === 'group' ? 'group' : 'bot', memberIds: input.memberIds ?? [], members: [],
    unread: false, createdAt: data.createdAt, updatedAt: data.createdAt,
    lastActivityAt: data.createdAt, lastViewedAt: data.createdAt, lastEntryText: input.transcript?.at(-1)?.content ?? '',
    transcript: input.transcript ?? [], routines: input.routines ?? [], memories: input.memories ?? [], pendingConfirmations: [],
  }
}

export function demoBots(state) {
  if (!state.bots) state.bots = state.data.bots.map((input) => makeBot(state, input))
  return state.bots
}

function emit(state, botId, update) {
  for (const stream of state.botStreams ?? []) {
    if (!stream.destroyed) stream.write('data: ' + JSON.stringify({ botId, update }) + '\n\n')
  }
}

export async function handleBots(state, route, search, method, readBody, reply, missing, { origin, response }) {
  const bots = demoBots(state)
  const [id, surface, operation, verb] = route
  if (id === 'events' || id === 'activity') {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    if (id === 'activity') {
      const idle = bots.map((bot) => ({ id: bot.id, color: bot.avatarColor, shape: bot.avatarShape }))
      return response.end('data: ' + JSON.stringify({ type: 'snapshot', idle, active: [] }) + '\n\n')
    }
    response.write(': connected\n\n')
    state.botStreams ??= new Set()
    state.botStreams.add(response)
    response.once('close', () => state.botStreams.delete(response))
    return
  }

  if (!id && method === 'GET') return reply({ bots })
  if (!id && method === 'POST') {
    const body = await readBody()
    if (typeof body.name !== 'string' || !body.name.trim()) return reply({ error: { code: 'INVALID_BOT' } }, 400)
    const bot = makeBot(state, body)
    bot.members = bots.filter((item) => bot.memberIds.includes(item.id))
      .map(({ id, name, workAgentId, avatarShape, avatarColor, updatedAt }) => ({ id, name, workAgentId, avatarShape, avatarColor, updatedAt }))
    bots.push(bot)
    return reply({ bot }, 201)
  }

  const bot = bots.find((item) => item.id === id)
  if (!bot) return missing()
  if (!surface && method === 'GET') return reply(search.get('view') === 'timeline' ? { transcript: bot.transcript } : { bot })
  if (!surface && method === 'PATCH') {
    const input = await readBody()
    for (const name of ['name', 'description', 'instructions', 'avatarShape', 'avatarColor', 'providerId', 'modelId']) {
      if (typeof input[name] === 'string') bot[name] = input[name]
    }
    bot.updatedAt = new Date().toISOString()
    return reply({ bot })
  }
  if (!surface && method === 'DELETE') {
    state.bots = bots.filter((item) => item.id !== id)
    return reply({ ok: true })
  }
  if (surface === 'avatar') {
    response.writeHead(302, { location: '/openlink/navigation/home.svg', 'cache-control': 'no-store' })
    return response.end()
  }
  if (surface === 'view') { bot.unread = false; return reply({ ok: true }) }
  if (surface === 'warm') return reply({ ok: true, status: 'ready', runtimeStatus: 'ready', bot })
  if (surface === 'computer') return reply({ desktopUrl: desktopSessionUrl(origin) })
  if (surface === 'routines') {
    const input = await readBody()
    const routine = bot.routines.find((item) => item.id === operation)
    if (method === 'POST' && !operation) {
      bot.routines.push({ ...input, id: randomUUID(), isEnabled: input.isEnabled ?? true, nextRunAt: null, lastRunAt: null })
    } else if (method === 'PATCH' && routine) Object.assign(routine, input, { id: operation })
    else if (method === 'DELETE') bot.routines = bot.routines.filter((item) => item.id !== operation)
    else if (method === 'POST' && routine && verb === 'run') routine.lastRunAt = Date.now()
    return reply({ routines: bot.routines })
  }
  if (surface === 'memories') {
    if (method === 'DELETE') {
      const body = await readBody()
      bot.memories = body.all ? [] : bot.memories.filter((item) => item.id !== body.memoryId)
    }
    return reply({ memories: bot.memories })
  }
  if (surface === 'inspiration') return reply({ inspiration: {
    version: 1, agentId: id, config: { cadence: { meanIntervalMs: 900000, minIntervalMs: 600000, maxIntervalMs: 1200000, burstChance: 0.05 }, lenses: ['release-readiness'], topics: ['Atlas'] },
    nextFireAt: null, lastFiredAt: null, ledger: [], nominations: [], feedback: { useful: 0, notUseful: 0, dismissed: 0 },
    usage: { dayKey: state.data.createdAt.slice(0, 10), usd: 0, tokens: 0, runs: 0 },
  } })
  if (['confirmation', 'reactions'].includes(surface) && method === 'POST') return reply({ ok: true })
  if (surface === 'prompt' && method === 'POST') {
    const input = await readBody()
    if (typeof input.message !== 'string' || !input.message.trim()) return reply({ error: { code: 'MESSAGE_REQUIRED' } }, 400)
    const previous = input.clientNonce && bot.transcript.find((entry) => entry.clientNonce === input.clientNonce)
    if (previous) return reply({ accepted: true, entryId: previous.id })
    const entry = { kind: 'user-message', id: randomUUID(), content: input.message, timestampMs: Date.now(), clientNonce: input.clientNonce, replyTo: input.replyToId }
    bot.transcript.push(entry)
    reply({ accepted: true, entryId: entry.id })
    emit(state, id, { type: 'entry', entry })
    await wait(350)
    const answer = { kind: 'agent-message', id: randomUUID(), content: state.data.reply.join(''), timestampMs: Date.now() }
    bot.lastEntryText = answer.content
    bot.lastActivityAt = new Date().toISOString()
    bot.transcript.push(answer)
    emit(state, id, { type: 'entry', entry: answer })
    return emit(state, id, { type: 'done' })
  }
  return missing()
}
