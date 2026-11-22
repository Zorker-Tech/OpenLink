import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { chatEvents } from './state.mjs'

async function streamRun(state, chat, input, response, reply) {
  const message = typeof input.message === 'string' ? input.message.trim() : ''
  if (!message) return reply({ error: 'MESSAGE_REQUIRED' }, 400)
  if (chat.runStatus === 'running') return reply({ error: 'SESSION_BUSY' }, 409)
  const runId = randomUUID()
  const messageId = randomUUID()
  const assistantId = randomUUID()
  chat.runStatus = 'running'
  chat.runId = runId
  chat.updatedAt = new Date().toISOString()
  response.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' })
  const push = (event) => {
    chat.events.push(event)
    if (!response.destroyed) response.write(JSON.stringify(chatEvents(state, chat, chat.events.length - 1)[0]) + '\n')
  }
  push({ type: 'session.started' })
  push({ type: 'message.user', messageId, text: message, attachments: Array.isArray(input.attachments) ? input.attachments : undefined, replacesMessageId: input.editMessageId })
  let text = ''
  for (const delta of state.data.reply) {
    await wait(210)
    if (chat.runStatus !== 'running' || chat.runId !== runId) break
    push({ type: 'message.delta', messageId: assistantId, delta })
    text += delta
  }
  if (chat.runId === runId) {
    if (text) push({ type: 'message.completed', messageId: assistantId, text })
    push({ type: 'session.completed', durationMs: 630 })
    if (chat.runStatus === 'running') chat.runStatus = 'completed'
  }
  response.end()
}

export async function handleChat(state, route, search, method, readBody, reply, missing, context) {
  const [id, surface, operation] = route
  const chat = state.chats.find((item) => item.id === id)
  if (!chat) return missing()
  if (surface === 'events' && method === 'POST') return streamRun(state, chat, await readBody(), context.response, reply)
  if (surface === 'run') {
    return reply({
      run: chat.runId ? { id: chat.runId, status: chat.runStatus, heartbeatAt: chat.updatedAt } : null,
      events: chatEvents(state, chat, Number(search.get('since') ?? -1)),
    })
  }
  if (surface === 'control') {
    const body = await readBody()
    const action = body.action
    if (action === 'interrupt' && chat.runStatus === 'running') chat.runStatus = 'cancelled'
    if (action === 'pause' || action === 'resume') chat.paused = action === 'pause'
    if (action === 'plan' || action === 'default') chat.mode = action
    if (action === 'goal' && typeof body.text === 'string') chat.goal = { objective: body.text, status: 'active', tokensUsed: 0 }
    if (action === 'goal-clear') chat.goal = null
    const result = { busy: chat.runStatus === 'running', mode: chat.mode ?? 'default', goal: chat.goal ?? null }
    if (action === 'fork') {
      const id = randomUUID()
      state.chats.unshift({ ...structuredClone(chat), id, title: chat.title + ' · Fork', runStatus: 'idle', runId: null })
      return reply({ ok: true, result, fork: { path: `/${state.data.account.id}/chat/${id}` } })
    }
    return reply({ ok: true, paused: chat.paused ?? false, result })
  }
  if (surface === 'queue') {
    if (method === 'GET') return reply({ items: chat.queue })
    const body = await readBody()
    const queueId = search.get('id') ?? body.id
    if (method === 'DELETE') {
      chat.queue = queueId ? chat.queue.filter((item) => item.id !== queueId) : []
      return reply({ ok: true })
    }
    if (method === 'PATCH') {
      const item = chat.queue.find((entry) => entry.id === queueId) ?? chat.queue[0]
      if (body.action === 'claim') return reply({ item })
      if (item && body.action === 'finish') chat.queue = chat.queue.filter((entry) => entry.id !== item.id)
      if (item && typeof body.text === 'string') item.text = body.text
      return reply({ ok: true, item })
    }
    const item = { ...body, id: body.id ?? randomUUID(), message: body.message ?? body.text ?? '', status: 'pending', createdAt: new Date().toISOString() }
    chat.queue.push(item)
    return reply({ item }, 201)
  }
  if (surface === 'runtime-resources' || surface === 'prompt-resources') {
    return reply({
      agent: chat.agent ?? 'codex', source: 'OpenLink Demo', accessMode: chat.accessMode ?? 'restricted',
      mcpServers: [], skills: state.data.skills, permissionProfiles: [], instructions: [],
      computer: { available: true, desktop: true, browser: true }, imageGeneration: false,
      commands: [], models: state.data.models,
    })
  }
  if (surface === 'codex' && operation === 'resources') return reply({ skills: state.data.skills, plugins: [], marketplaces: [], apps: [], mcpServers: [] })
  if (surface === 'codex' && operation === 'plugins') return reply({ ok: true })
  if (surface === 'lease') return reply({ ok: true, status: 'ready' })
  if (surface === 'title') return reply({ title: chat.title })
  if (surface === 'context') return reply({ context: [], files: [], threads: [], suggestions: [] })
  if (surface === 'network-access') {
    if (method !== 'GET') chat.networkAccess = (await readBody()).enabled === true
    return reply({ enabled: chat.networkAccess ?? false, ok: true })
  }
  if (surface === 'git' && operation === 'binding') {
    if (method !== 'GET') chat.gitRef = (await readBody()).ref ?? null
    return reply({ binding: chat.gitRef ? { ref: chat.gitRef } : null })
  }
  if (surface === 'git') return reply({ currentBranch: 'main', branches: [{ name: 'main', current: true }], versions: [{ id: 'main', ref: 'main', name: 'main', kind: 'branch' }] })
  if (surface === 'extension-ui-response') return reply({ ok: true })
  if (surface === 'computer-services') {
    const service = { id: 'web-5173', name: 'Atlas Dashboard', port: 5173, protocol: 'http', status: 'running', httpStatus: 200 }
    if (method === 'POST') return reply({ tunnel: { url: context.origin + '/__openlink/demo/preview/browser', service } })
    return reply({ computerStatus: 'ready', services: [service] })
  }
  if (surface === 'uploads') {
    if (method === 'DELETE') return reply({ ok: state.uploads.delete(search.get('id')) })
    const form = await context.readForm()
    const files = [...form.values()].filter((item) => item instanceof Blob)
    const batchId = randomUUID()
    const attachments = await Promise.all(files.map(async (file) => {
      const uploadId = randomUUID()
      const bytes = Buffer.from(await file.arrayBuffer())
      const item = { type: 'file', uploadId, batchId, filename: file.name, mediaType: file.type || 'application/octet-stream', sizeBytes: file.size, sha256: createHash('sha256').update(bytes).digest('hex') }
      state.uploads.set(uploadId, item)
      return item
    }))
    return reply({ attachments }, 201)
  }
  if (surface === 'supabase') {
    const data = state.data.database
    if (operation === 'studio-session') return reply({ iframeUrl: context.origin + '/' + state.data.account.id + '/chat/' + id + '/data?embedded=1' })
    if (operation === 'management') {
      const body = await readBody()
      const table = {
        tables: { tables: data.tables }, database: { database: data.database }, query: { query: String(body.query ?? ''), csv: data.csv },
        'auth-users': { users: data.users }, 'storage-buckets': { buckets: data.buckets }, functions: { functions: data.functions },
        realtime: { services: data.services }, services: { services: data.services }, logs: { log: data.log, service: String(body.service ?? 'postgres') },
      }
      return Object.hasOwn(table, body.operation) ? reply({ operation: body.operation, ...table[body.operation] }) : missing()
    }
    return reply({ supabase: { url: context.origin + '/api/openlink-zokerbase', publishableKey: 'demo-public', anonKey: 'demo-anon', revision: 'demo/atlas' } })
  }
  return missing()
}
