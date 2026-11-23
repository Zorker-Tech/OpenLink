import type { OpenLinkAgentEvent } from './agent-runtime/events'
import type { ConfirmationEntry, ConfirmationField } from '@zorker/bot-demo'

export const BOT_CONFIRMATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/

export interface BotConfirmationRequest extends Omit<ConfirmationEntry['confirmation'], 'status'> {
  confirmationKind?: 'approval' | 'question'
}

type RequestedConfirmation = Extract<OpenLinkAgentEvent, { type: 'confirmation.requested' }>

function boundedText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim().slice(0, limit)
  return text || undefined
}

function confirmationOptions(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const options = [...new Set(value.flatMap((option) => {
    const text = boundedText(option, 300)
    return text ? [text] : []
  }))].slice(0, 24)
  return options.length ? options : undefined
}

export function parseBotQuestionWidget(card: Record<string, unknown>): BotConfirmationRequest | null {
  if (card.kind !== 'bot-question' || typeof card.id !== 'string' || !BOT_CONFIRMATION_ID_PATTERN.test(card.id)) return null
  const method = card.method === 'confirm' || card.method === 'select' || card.method === 'input' || card.method === 'editor' || card.method === 'form' || card.method === 'vault-login' || card.method === 'computer-handoff'
    ? card.method : undefined
  const fields: ConfirmationField[] = []
  if (method === 'form') {
    if (!Array.isArray(card.fields) || !card.fields.length || card.fields.length > 8) return null
    for (const value of card.fields) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
      const { id, label, kind, required, options, placeholder } = value as Record<string, unknown>
      const name = boundedText(label, 300)
      const choices = confirmationOptions(options)
      const hint = boundedText(placeholder, 300)
      if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(id) || ['constructor', 'prototype'].includes(id)
        || fields.some(field => field.id === id) || !name || (kind !== 'text' && kind !== 'textarea' && kind !== 'select')
        || (kind === 'select' && !choices?.length)) return null
      fields.push({ id, label: name, kind, required: required === true, ...(choices ? { options: choices } : {}), ...(hint ? { placeholder: hint } : {}) })
    }
  }
  const message = boundedText(card.prompt, 4_000)
  const options = confirmationOptions(card.options)
  const placeholder = boundedText(card.placeholder, 300)
  if (method === 'select' && !options?.length) return null
  let vaultOrigin: string | undefined
  if (method === 'vault-login') {
    try {
      if (typeof card.origin !== 'string' || card.origin.length > 2048) return null
      const url = new URL(card.origin)
      if (url.protocol !== 'https:' || url.origin !== card.origin) return null
      vaultOrigin = url.origin
    } catch { return null }
  }
  return {
    id: card.id,
    title: boundedText(card.title, 300) || 'Confirmation needed',
    ...(message ? { message } : {}), ...(options ? { options } : {}), ...(placeholder ? { placeholder } : {}),
    ...(method ? { inputKind: method } : {}), ...(fields.length ? { fields } : {}),
    ...(vaultOrigin ? { vaultOrigin } : {}),
    confirmationKind: method === 'confirm' ? 'approval' : 'question',
  }
}

/** Convert a canonical confirmation event into the bounded shape the dock can render and resolve. */
export function botConfirmationRequest(event: RequestedConfirmation): BotConfirmationRequest | null {
  if (!BOT_CONFIRMATION_ID_PATTERN.test(event.confirmationId)) return null
  const message = boundedText(event.message, 4_000)
  const options = confirmationOptions(event.options)
  const inputKind = event.inputKind === 'confirm' || event.inputKind === 'select' || event.inputKind === 'input' || event.inputKind === 'editor'
    ? event.inputKind
    : undefined
  const confirmationKind = event.confirmationKind === 'approval' || event.confirmationKind === 'question'
    ? event.confirmationKind
    : undefined
  return {
    id: event.confirmationId,
    title: boundedText(event.title, 300) || 'Confirmation needed',
    ...(message ? { message } : {}),
    ...(options ? { options } : {}),
    ...(inputKind ? { inputKind } : {}),
    ...(confirmationKind ? { confirmationKind } : {}),
  }
}

/**
 * A Bot question card is a Work-host `send-message` widget. It stays pending
 * until a later `event` entry records the answer, so reopening the Bot shows
 * the same unresolved question without a second authority.
 */
export function pendingBotConfirmationsFromWorkHostEntries(
  entries: readonly Record<string, unknown>[],
): BotConfirmationRequest[] {
  const pending = new Map<string, BotConfirmationRequest>()
  for (const entry of entries) {
    const kind = typeof entry.kind === 'string' ? entry.kind : ''
    if (kind === 'send-message') {
      if (entry.respondedValue != null || entry.widgetSkipped === true || entry.widgetDismissed === true) continue
      const message = entry.message
      if (message === null || typeof message !== 'object' || Array.isArray(message)) continue
      const record = message as Record<string, unknown>
      if (record.type !== 'widget') continue
      const widget = record.widget
      if (widget === null || typeof widget !== 'object' || Array.isArray(widget)) continue
      const parsed = parseBotQuestionWidget(widget as Record<string, unknown>)
      if (parsed) pending.set(parsed.id, parsed)
      continue
    }
    if (kind === 'event') {
      const event = entry.event
      if (event === null || typeof event !== 'object' || Array.isArray(event)) continue
      const record = event as Record<string, unknown>
      if (record.type === 'confirmation-resolved' && typeof record.extensionUiId === 'string') {
        pending.delete(record.extensionUiId)
      }
    }
  }
  return [...pending.values()]
}

/** Replay the durable event log so a reopened Bot still shows unresolved approvals. */
export function pendingBotConfirmations(events: readonly OpenLinkAgentEvent[]): BotConfirmationRequest[] {
  const pending = new Map<string, BotConfirmationRequest>()
  for (const event of events) {
    if (event.type === 'confirmation.requested') {
      const request = botConfirmationRequest(event)
      if (request) pending.set(request.id, request)
    } else if (event.type === 'confirmation.resolved') {
      pending.delete(event.confirmationId)
    }
  }
  return [...pending.values()]
}
