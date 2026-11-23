import { botInstructionHandlers } from '@/lib/bot-instructions.server'

export const runtime = 'nodejs'

export const { GET, POST } = botInstructionHandlers('workflows')
