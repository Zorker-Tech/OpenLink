import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { record, type ChannelConnection } from './bot-connector-store.ts'

const field = (value: unknown, limit = 300) => typeof value === 'string' ? value.slice(0, limit) : ''

export function readBotChannelEvent(channel: ChannelConnection, body: Buffer, headers: Record<string, unknown>, now = Date.now()) {
  const slack = channel.provider === 'slack'
  const stamp = field(headers.timestamp, 32)
  if (slack && (!/^\d{10}$/.test(stamp) || Math.abs(now - Number(stamp) * 1000) > 300_000)) {
    return { outcome: 'unauthorized' } as const
  }

  const hmac = createHmac('sha256', channel.secret)
  if (slack) hmac.update(`v0:${stamp}:`)
  const signature = (slack ? 'v0=' : 'sha256=') + hmac.update(body).digest('hex')
  const received = Buffer.from(field(headers.signature, 100))
  if (received.length !== signature.length || !timingSafeEqual(received, Buffer.from(signature))) {
    return { outcome: 'unauthorized' } as const
  }

  let event: Record<string, unknown>
  try {
    event = record(JSON.parse(body.toString('utf8')))
  } catch {
    return { outcome: 'ignored' } as const
  }
  if (slack && event.type === 'url_verification' && typeof event.challenge === 'string') {
    return { outcome: 'challenge', challenge: field(event.challenge) } as const
  }

  const projected = slack ? slackEvent(event, channel.scope) : githubEvent(event, channel.scope, headers.event)
  if (!projected || projected.type !== channel.eventType) return { outcome: 'ignored' } as const

  // The nonce depends only on authenticated data. Provider delivery headers
  // can change during retries and are not covered by the signature.
  const nonce = createHash('sha256').update(channel.provider).update('\0').update(body).digest('hex')
  return { outcome: 'event', nonce, event: projected } as const
}

function slackEvent(payload: Record<string, unknown>, scope: string) {
  const event = record(payload.event)
  if (payload.type !== 'event_callback' || event.channel !== scope || event.bot_id || event.subtype) return null
  if (event.type !== 'app_mention' && event.type !== 'message') return null
  return { type: event.type, channel: scope, sender: field(event.user), text: field(event.text, 2_000) }
}

function githubEvent(payload: Record<string, unknown>, scope: string, type: unknown) {
  const repository = field(record(payload.repository).full_name)
  if (repository.toLowerCase() !== scope.toLowerCase()) return null
  const details = type === 'pull_request' ? record(payload.pull_request) : type === 'issues' ? record(payload.issue) : null
  const sender = field(record(payload.sender).login)
  if (details === null || typeof details.number !== 'number') return null
  if (payload.action !== 'opened' && payload.action !== 'assigned' && payload.action !== 'synchronize' && payload.action !== 'closed') return null
  return {
    type, action: payload.action, repository, sender,
    number: details.number, title: field(details.title), description: field(details.body, 2_000),
    url: field(details.html_url, 600), merged: details.merged === true,
  }
}
