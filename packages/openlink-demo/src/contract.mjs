import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { z } from 'zod'

const text = z.string().min(1)
const uid = z.uuid()
const list = (shape) => z.array(z.object(shape).passthrough())
const workspace = z.object({
  id: uid, name: text, slug: text, scopeType: z.enum(['personal', 'organization']), organizationId: uid.nullable(),
})
const scenarioSchema = z.object({
  version: z.literal(1),
  account: z.object({ id: uid, email: z.email(), password: text.min(6), nickname: text, inviteCode: text }),
  createdAt: z.iso.datetime(),
  workspaces: z.object({ personal: workspace, organization: workspace }),
  projectDefaults: z.object({ kind: z.enum(['code', 'research']), status: z.literal('active'), runtime_status: z.literal('ready') }).passthrough(),
  projects: list({ id: uid, name: text, slug: text, description: text, is_default: z.boolean() }).min(1),
  chats: list({ id: uid, project: text, title: text, prompt: text }).min(1),
  timeline: list({ type: text }).min(1),
  reply: z.array(text).min(1),
  preferences: z.object({
    theme: z.enum(['system', 'light', 'dark']), locale: text, chatPosition: z.enum(['left', 'right']),
    thinkingVisibility: z.enum(['summary', 'hidden']), customInstructions: z.string(),
  }),
  models: list({ providerId: text, modelId: text, modelName: text }),
  providers: list({ providerId: text, enabled: z.boolean(), enabledModelIds: z.array(text) }),
  embeddings: list({ providerId: text, enabled: z.boolean(), modelId: text }),
  skills: list({ id: uid, name: text, description: text, files: z.array(z.unknown()) }),
  bots: list({ id: uid, name: text, description: text, transcript: list({ id: text, kind: text, content: text, timestampMs: z.number() }), routines: z.array(z.unknown()), memories: z.array(z.unknown()) }),
  knowledge: z.object({
    collections: list({ id: uid, name: text, slug: text }),
    documents: list({ id: uid, collection_id: uid, title: text, source_content: text }),
    backend: z.object({ id: text, mode: text, status: text, vector_dimension: z.number() }).passthrough(),
  }),
  cloud: z.object({ connection: z.object({ id: text, state: text }).passthrough(), projects: list({ id: text, name: text, organizationId: text }) }),
  preview: z.object({
    targets: list({ id: text, label: text, port: z.number().int().positive() }),
    browser: z.object({ title: text, width: z.number().int().positive(), height: z.number().int().positive(), frameFile: z.string().regex(/^[a-z0-9-]+\.jpg$/) }),
    desktop: z.object({ title: text, width: z.number().int().min(128).max(1920), height: z.number().int().min(128).max(1200), background: text, panel: text, accent: text, frameFile: z.string().regex(/^[a-z0-9-]+\.bgrx\.gz$/) }),
    code: z.object({ file: text, content: text }),
  }),
  database: z.object({
    tables: list({ schema: text, name: text, kind: text }),
    database: z.object({ version: text, size: text, connections: z.number() }),
    users: list({ id: text, confirmed: z.boolean() }),
    buckets: list({ id: text, name: text, public: z.boolean() }),
    functions: list({ name: text }),
    services: list({ name: text, status: text, running: z.boolean() }),
    log: text, csv: text,
  }),
})

const replaySchema = z.object({
  start: text,
  steps: z.array(z.object({
    id: text, label: text, path: z.string().regex(/^\/(?!\/)/),
    seed: z.enum(['setup', 'anonymous', 'confirmation', 'nickname', 'organization', 'project', 'ready']),
    nativeOnly: z.boolean().optional(),
    mode: z.enum(['local', 'cloud']).optional(),
    connection: z.enum(['active', 'disconnected', 'reauth_required', 'load_error']).optional(),
  })),
})

const read = (file) => JSON.parse(readFileSync(new URL('../data/' + file, import.meta.url), 'utf8'))
export const scenario = scenarioSchema.parse(read('scenario.json'))
export const replay = replaySchema.parse(read('replay.json'))
export const previewFrame = readFileSync(new URL('../data/' + scenario.preview.browser.frameFile, import.meta.url))
const desktopFrameSize = scenario.preview.desktop.width * scenario.preview.desktop.height * 4
export const desktopFrame = gunzipSync(readFileSync(new URL('../data/' + scenario.preview.desktop.frameFile, import.meta.url)), { maxOutputLength: desktopFrameSize })
if (desktopFrame.length !== desktopFrameSize) throw new Error('Demo desktop frame does not match its declared dimensions')

const stepIds = new Set(replay.steps.map(({ id }) => id))
const projects = new Set(scenario.projects.map(({ slug }) => slug))
const collections = new Set(scenario.knowledge.collections.map(({ id }) => id))
if (stepIds.size !== replay.steps.length || !stepIds.has(replay.start) ||
    scenario.projects.filter(({ is_default: isDefault }) => isDefault).length !== 1 ||
    scenario.chats.some(({ project }) => !projects.has(project)) ||
    scenario.knowledge.documents.some(({ collection_id: id }) => !collections.has(id))) {
  throw new Error('Demo JSON contains invalid replay or fixture references')
}
