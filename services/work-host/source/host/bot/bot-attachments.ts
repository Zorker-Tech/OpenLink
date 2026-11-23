import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AUDIO_MIME_FROM_EXTENSION } from '../../shared/media/media-extensions.ts'
import { getAgentMediaStoreRoots } from '../attachments/attachment-paths.ts'
import { ingestAttachmentBytes } from '../attachments/attachments-service.ts'
import { resolveSlateAgentDir } from '../storage/agent-paths.ts'
import type { SlateGroupConfig } from '../groups/group-store.ts'
import { record } from './bot-connector-store.ts'

export const BOT_ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024
const MAX_ENCODED = Math.ceil(BOT_ATTACHMENT_MAX_BYTES / 3) * 4
const images = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' } as Record<string, string>

function audioMime(extension: string, data: Buffer): string | undefined {
  const mime = AUDIO_MIME_FROM_EXTENSION[extension]
  if (!mime || data.length < 12) return undefined
  const tag = data.toString('ascii', 0, 4)
  const frameSync = data[0] === 0xff && (data[1]! & 0xe0) === 0xe0
  const valid =
    mime === 'audio/webm' ? data.readUInt32BE(0) === 0x1a45dfa3
    : mime === 'audio/ogg' ? tag === 'OggS'
    : mime === 'audio/mp4' ? data.toString('ascii', 4, 8) === 'ftyp'
    : mime === 'audio/flac' ? tag === 'fLaC'
    : mime === 'audio/wav' ? tag === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE'
    : (mime === 'audio/aac' || mime === 'audio/mpeg') && (data.toString('ascii', 0, 3) === 'ID3' || frameSync)
  return valid ? mime : undefined
}

export type BotGroupAttachment = { type: 'attachment'; url: string; file_name: string }
export type BotGroupAttachmentAccess = {
  roomId: string
  available: () => boolean
  canSend: () => boolean
  read: () => ReturnType<typeof prepareBotGroupAttachments>
}

export function isBotAttachmentGroup(config: SlateGroupConfig | null): config is SlateGroupConfig {
  return config?.externalId != null && config.sharedRoomId == null && !config.remoteMembers?.length
}

function filename(value: unknown): string | null {
  return typeof value === 'string' && value.trim() && value.length <= 240 && value !== '.' && value !== '..' && !/[/\\\u0000-\u001f\u007f]/.test(value) ? value : null
}

function decodeBotAttachment(value: unknown) {
  const upload = record(value)
  const name = filename(upload.filename)
  const encoded = upload.contentBase64
  if (!name || typeof encoded !== 'string' || !encoded.length || encoded.length > MAX_ENCODED || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('Invalid Bot attachment')
  const data = Buffer.from(encoded, 'base64')
  if (data.byteLength > BOT_ATTACHMENT_MAX_BYTES || data.toString('base64') !== encoded) throw new Error('Invalid Bot attachment')
  return { name, data }
}

async function storeDecodedBotAttachment(agentId: string, { name, data }: { name: string; data: Buffer }) {
  const extension = extname(name)
  const stored = await ingestAttachmentBytes(resolveSlateAgentDir(agentId), /^[.][a-z0-9]{1,16}$/i.test(extension) ? `attachment${extension}` : 'attachment.bin', data)
  return { path: stored.absolutePath, name }
}

export function storeBotAttachment(agentId: string, value: unknown) {
  return storeDecodedBotAttachment(agentId, decodeBotAttachment(value))
}

export async function storeBotMeetingAudio(agentId: string, value: unknown) {
  const file = decodeBotAttachment(value)
  const mediaType = audioMime(extname(file.name).toLowerCase(), file.data)
  if (!mediaType) throw new Error('Invalid meeting audio')
  const stored = await storeDecodedBotAttachment(agentId, file)
  return { ...stored, mediaType, data: file.data }
}

export function storeBotSpeechAttachment(agentId: string, data: Buffer) {
  if (data.byteLength > BOT_ATTACHMENT_MAX_BYTES || audioMime('.mp3', data) !== 'audio/mpeg') throw new Error('Invalid Bot speech audio')
  return storeDecodedBotAttachment(agentId, { name: 'AI voice message.mp3', data })
}

export async function stageBotAttachmentUploads(agentId: string, value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 4) throw new Error('Invalid Bot attachment batch')
  const uploads = value.map(decodeBotAttachment)
  return Promise.all(uploads.map(upload => storeDecodedBotAttachment(agentId, upload)))
}

async function readBotAttachment(agentId: string, path: string): Promise<Buffer | null> {
  const roots = getAgentMediaStoreRoots(resolveSlateAgentDir(agentId))
  if (!roots.includes(dirname(path)) || !/^[a-f0-9]{64}\.[^/\\]+$/i.test(basename(path))) return null
  try {
    const owner = await realpath(resolveSlateAgentDir(agentId))
    const root = await realpath(dirname(path))
    if (dirname(root) !== owner || basename(root) !== basename(dirname(path))) return null
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const info = await file.stat()
      if (!info.isFile() || !info.size || info.size > BOT_ATTACHMENT_MAX_BYTES) return null
      const data = Buffer.alloc(info.size)
      const { bytesRead } = await file.read(data, 0, data.length, 0)
      return bytesRead === info.size ? data : null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

export function botAttachmentReference(value: unknown) {
  const entry = record(value)
  const message = record(entry?.message)
  const source = entry?.kind === 'user-attachment' ? entry.file_path
    : entry?.kind === 'send-message' && ['attachment', 'image', 'video'].includes(String(message.type)) ? message.url : undefined
  if (typeof source !== 'string') return null
  let path: string
  try { path = source.startsWith('file://') ? fileURLToPath(source) : source } catch { return null }
  const name = filename(entry.kind === 'user-attachment' ? entry.file_name : message.file_name) ?? basename(path)
  return { path, name }
}

export async function findBotAttachment(agentId: string, entries: unknown, entryId: string) {
  if (!Array.isArray(entries)) return null
  const reference = botAttachmentReference(entries.find(entry => record(entry).id === entryId))
  if (!reference) return null
  const { path, name } = reference
  const data = await readBotAttachment(agentId, path)
  if (!data) return null
  const extension = extname(path).toLowerCase()
  return { filename: name, contentBase64: data.toString('base64'), mediaType: images[extension] ?? audioMime(extension, data) ?? 'application/octet-stream' }
}

function toWorkerAttachment(path: string, name: string, data: Buffer, batchId: string) {
  const extension = extname(path).toLowerCase()
  const imageType = images[extension]
  const contentBase64 = data.toString('base64')
  if (imageType) return { type: 'image' as const, filename: name, mediaType: imageType, url: `data:${imageType};base64,${contentBase64}` }
  return {
    type: 'file' as const, uploadId: randomUUID(), batchId, filename: name, mediaType: audioMime(extension, data) ?? 'application/octet-stream',
    sizeBytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), contentBase64,
  }
}

export async function prepareBotGroupAttachments(roomId: string, entries: readonly unknown[]) {
  const batchId = randomUUID()
  const files = await Promise.all(entries.slice(-4).map(async entry => {
    const reference = botAttachmentReference(entry)
    if (!reference) return null
    const data = await readBotAttachment(roomId, reference.path)
    return data ? toWorkerAttachment(reference.path, reference.name, data, batchId) : null
  }))
  return files.filter(file => file !== null)
}

export async function prepareBotWorkerAttachments(agentId: string, options: {
  selectedImages?: readonly unknown[]
  selectedVideos?: readonly unknown[]
  attachedFilePaths?: readonly string[]
  attachmentNames?: ReadonlyMap<string, string>
}) {
  const paths = [
    ...options.selectedImages?.map(value => record(value).path) ?? [],
    ...options.selectedVideos?.map(value => record(value).path) ?? [],
    ...options.attachedFilePaths ?? [],
  ]
  if (paths.length > 4) throw new Error('Too many Bot attachments')
  const batchId = randomUUID()
  return Promise.all(paths.map(async source => {
    if (typeof source !== 'string') throw new Error('Invalid Bot attachment')
    const data = await readBotAttachment(agentId, source)
    if (!data) throw new Error('The Bot attachment could not be loaded')
    const name = filename(options.attachmentNames?.get(source)) ?? basename(source)
    return toWorkerAttachment(source, name, data, batchId)
  }))
}
