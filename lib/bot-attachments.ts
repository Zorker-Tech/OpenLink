export const BOT_ATTACHMENT_LIMIT = 4
export const BOT_ATTACHMENT_BYTES = 2 * 1024 * 1024

export type BotAttachmentUpload = { filename: string; contentBase64: string }

export function parseBotAttachmentUploads(value: unknown): BotAttachmentUpload[] | null {
  if (!Array.isArray(value) || !value.length || value.length > BOT_ATTACHMENT_LIMIT) return null
  const uploads: BotAttachmentUpload[] = []
  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null
    const { filename, contentBase64 } = candidate as Record<string, unknown>
    if (typeof filename !== 'string' || !filename.trim() || filename.length > 240 || filename === '.' || filename === '..' || /[/\\\u0000-\u001f\u007f]/.test(filename)
      || typeof contentBase64 !== 'string' || !contentBase64.length || contentBase64.length > Math.ceil(BOT_ATTACHMENT_BYTES / 3) * 4
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(contentBase64) || contentBase64.length % 4 !== 0) return null
    const padding = contentBase64.endsWith('==') ? 2 : contentBase64.endsWith('=') ? 1 : 0
    if (contentBase64.length / 4 * 3 - padding > BOT_ATTACHMENT_BYTES) return null
    uploads.push({ filename, contentBase64 })
  }
  return uploads
}
