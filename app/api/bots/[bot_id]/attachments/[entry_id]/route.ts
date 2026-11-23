import { getBot } from '@/lib/bots'
import { botAttachmentByteRange } from '@/lib/bot-attachments'
import { readBotAttachment } from '@/lib/work-host-client.server'
import { createClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'

export async function GET(request: Request, context: { params: Promise<{ bot_id: string; entry_id: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response(null, { status: 401 })
  const { bot_id: botId, entry_id: entryId } = await context.params
  if (!entryId || entryId.length > 256) return new Response(null, { status: 404 })
  const bot = await getBot(supabase, user.id, botId)
  if (!bot) return new Response(null, { status: 404 })
  const attachment = await readBotAttachment(bot.workAgentId, entryId).catch(() => null)
  if (!attachment) return new Response(null, { status: 404 })

  const audio = /^audio\/(?:aac|flac|mp4|mpeg|ogg|wav|webm)$/.test(attachment.mediaType)
  const inline = new URL(request.url).searchParams.get('preview') === '1' && (audio || /^image\/(?:jpeg|png|gif|webp)$/.test(attachment.mediaType))
  let name = 'attachment'
  try { name = encodeURIComponent(attachment.filename).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16)}`) } catch {}
  const bytes = new Uint8Array(Buffer.from(attachment.contentBase64, 'base64'))
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'Content-Type': inline ? attachment.mediaType : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
    'X-Content-Type-Options': 'nosniff',
  })
  const range = inline && audio ? botAttachmentByteRange(request.headers.get('range'), bytes.length) : null
  if (inline && audio) headers.set('Accept-Ranges', 'bytes')
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${bytes.length}`)
    return new Response(null, { status: 416, headers })
  }
  const body = range ? bytes.subarray(range.start, range.end + 1) : bytes
  if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${bytes.length}`)
  headers.set('Content-Length', String(body.length))
  return new Response(body, { status: range ? 206 : 200, headers })
}
