import assert from 'node:assert/strict'
import { test } from 'node:test'
import { searchBotHistory } from '../../source/host/bot/bot-history-search.ts'

test('searches older pages for visible messages, attachments and meeting text', async () => {
  const reads: [string, number | undefined][] = []
  const hits = await searchBotHistory({ query: '进度', agentIds: ['bot-a', 'bot-a', '../outside', 'group-a'] }, (bot, before) => {
    reads.push([bot, before])
    if (bot === 'group-a') return { entries: [{ id: 'attachment', kind: 'send-message', timestampMs: 8, message: {
      type: 'attachment', url: 'file:///private/hashed.bin', file_name: '项目进度.pdf',
    } }] }
    if (before === 12) return { entries: [
      { id: 'old', kind: 'message', role: 'user', timestampMs: 1, content: '项目进度如何？' },
      { id: 'meeting', kind: 'user-attachment', file_path: '/private/recording.opus', timestampMs: 2,
        meeting: { speech: { status: 'transcribed', text: '汇报进度。' } } },
    ] }
    return { nextBeforeSeq: 12, entries: [
      { id: 'hidden', kind: 'message', role: 'user', content: '[SLATE_HIDDEN_PROMPT] 进度' },
      { id: 'stream', kind: 'send-message', streaming: true, message: { type: 'text', content: '进度草稿' } },
      { id: 'internal', kind: 'message', role: 'assistant', content: '内部进度', hiddenOutboundAgentPeerMessage: true },
      { id: 'status', kind: 'send-message', message: { type: 'bot-activity', content: '进度内部工具' } },
      { id: 'url', kind: 'send-message', message: { type: 'attachment', url: 'https://files.test/url?key=进度' } },
      { id: 'visible', kind: 'send-message', timestampMs: 9, message: { type: 'text', content: '进度正常。' } },
    ] }
  })
  assert.deepEqual(reads, [['bot-a', undefined], ['bot-a', 12], ['group-a', undefined]])
  assert.deepEqual(hits.map(hit => [hit.entryId, hit.kind, hit.snippet]), [
    ['visible', 'message', '进度正常。'],
    ['attachment', 'attachment', '项目进度.pdf'],
    ['meeting', 'attachment', '汇报进度。'],
    ['old', 'message', '项目进度如何？'],
  ])
  assert(!JSON.stringify(hits).includes('/private/'))
})

test('retains only the newest matches across authorized chats', async () => {
  const hits = await searchBotHistory({ query: 'Review', agentIds: ['bot-a', 'bot-b'] }, agentId => ({
    entries: Array.from({ length: 40 }, (_, index) => ({
      id: agentId + '-' + index,
      timestampMs: (agentId === 'bot-b' ? 100 : 0) + index,
      kind: 'message', role: 'assistant', content: 'Review results',
    })),
  }))
  assert.equal(hits.length, 30)
  assert(hits.every(hit => hit.agentId === 'bot-b'))
  assert.equal(hits[0]?.timestampMs, 139)
  assert.equal(hits[29]?.timestampMs, 110)
})
