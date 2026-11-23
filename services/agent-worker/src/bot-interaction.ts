import { Type } from '@earendil-works/pi-ai'

const fieldId = '^[A-Za-z][A-Za-z0-9_-]{0,47}$'
const choices = Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { minItems: 1, maxItems: 24 })

export const askUserParameters = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 300 }),
  message: Type.Optional(Type.String({ maxLength: 4000 })),
  mode: Type.Union([Type.Literal('confirm'), Type.Literal('select'), Type.Literal('input'), Type.Literal('editor'), Type.Literal('form')]),
  options: Type.Optional(choices),
  fields: Type.Optional(Type.Array(Type.Object({
    id: Type.String({ pattern: fieldId }),
    label: Type.String({ minLength: 1, maxLength: 300 }),
    kind: Type.Union([Type.Literal('text'), Type.Literal('textarea'), Type.Literal('select')]),
    required: Type.Optional(Type.Boolean()),
    placeholder: Type.Optional(Type.String({ maxLength: 300 })),
    options: Type.Optional(choices),
  }), { minItems: 1, maxItems: 8 })),
})

export type BotQuestionInput = {
  title: string
  message?: string
  mode: 'confirm' | 'select' | 'input' | 'editor' | 'form'
  options?: string[]
  fields?: { id: string; label: string; kind: 'text' | 'textarea' | 'select'; required?: boolean; placeholder?: string; options?: string[] }[]
}

export function prepareBotQuestion(parameters: BotQuestionInput): Record<string, unknown> {
  const { mode, title, message, options, fields } = parameters
  if (!title.trim()) throw new Error('A title is required')
  if (mode === 'select' && (!options?.length || options.some(option => !option.trim() || option.trim() !== option) || new Set(options).size !== options.length)) {
    throw new Error('Provide distinct choices without surrounding spaces')
  }
  if (mode === 'form' && (!fields?.length || fields.length > 8 || new Set(fields.map(field => field.id)).size !== fields.length || fields.some(field =>
    !new RegExp(fieldId).test(field.id) || ['constructor', 'prototype'].includes(field.id) || !field.label.trim()
    || (field.kind === 'select' && (!field.options?.length || field.options.some(option => !option.trim() || option.trim() !== option) || new Set(field.options).size !== field.options.length))
  ))) throw new Error('Provide distinct, valid form fields. Use options for each choice field.')
  return { method: mode, title, ...(message ? { message } : {}), ...(mode === 'select' ? { options } : {}), ...(mode === 'form' ? { fields } : {}) }
}

export function parseBotAnswer(parameters: BotQuestionInput, response: { confirmed?: boolean; value?: string; cancelled?: true }): boolean | string | Record<string, string> | null {
  if (response.cancelled) return parameters.mode === 'confirm' ? false : null
  if (parameters.mode === 'confirm') {
    if (typeof response.confirmed !== 'boolean') throw new Error('An approval decision is required')
    return response.confirmed
  }
  const value = response.value
  if (typeof value !== 'string') throw new Error('An answer is required')
  if (parameters.mode === 'select' && !parameters.options?.includes(value)) throw new Error('Select one of the listed options')
  if (parameters.mode !== 'form') return value
  const fields = parameters.fields ?? []
  const values: unknown = JSON.parse(value)
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('A form answer is required')
  const entries = Object.entries(values)
  if (entries.some(([id]) => !fields.some(field => field.id === id))) throw new Error('The answer contains an unknown field')
  const answers: Array<[string, string]> = []
  for (const field of fields) {
    const answer = entries.find(([id]) => id === field.id)?.[1]
    if (answer === undefined || answer === '') {
      if (field.required) throw new Error('Complete the required fields')
      continue
    }
    if (typeof answer !== 'string' || (field.required && !answer.trim()) || answer.length > (field.kind === 'textarea' ? 4000 : 1000)
      || (field.kind === 'select' && !field.options?.includes(answer))) throw new Error('One or more form answers are invalid')
    answers.push([field.id, answer])
  }
  return Object.fromEntries(answers)
}
