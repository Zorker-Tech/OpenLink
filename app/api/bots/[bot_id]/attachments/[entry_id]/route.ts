import { getBot } from '@/lib/bots'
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

  const inline = new URL(request.url).searchParams.get('preview') === '1' && /^image\/(?:jpeg|png|gif|webp)$/.test(attachment.mediaType)
  let name = 'attachment'
  try { name = encodeURIComponent(attachment.filename).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16)}`) } catch {}
  return new Response(new Uint8Array(Buffer.from(attachment.contentBase64, 'base64')), {
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': inline ? attachment.mediaType : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
