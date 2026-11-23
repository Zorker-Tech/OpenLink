import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BotSubagents } from '../../source/host/bot/bot-subagents.ts'
import type { BotRuntimeBinding } from '../../source/host/bot/bot-runtime-store.ts'

const binding = {
  agentId: 'bot-one', workerUrl: 'https://worker.test', workerHeaders: { Authorization: 'Bearer fixture-key' },
} as BotRuntimeBinding

test('delegated tasks run concurrently, queue excess work, and keep results in their parent scope', async t => {
  const root = mkdtempSync(join(tmpdir(), 'bot-subagents-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, binding.agentId), { recursive: true })
  const frames = new Map<string, ReadableStreamDefaultController<Uint8Array>>()
  const encoder = new TextEncoder()
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://worker.test/v1/subagents/run')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-key')
    const { task } = JSON.parse(String(init.body))
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        frames.set(task, controller)
        init.signal?.addEventListener('abort', () => controller.error(init.signal!.reason), { once: true })
      },
    }))
  })
  const publish: string[] = []
  const readBinding = (agentId: string) => agentId === binding.agentId ? binding : null
  const tasks = new BotSubagents(root, readBinding, agentId => publish.push(agentId))
  const start = (title: string, operation?: string) => tasks.handle(binding.agentId, { action: 'start', task: title, title }, undefined, operation)
  const first = await start('Inspect A', 'operation-a')
  assert.equal((await start('Inspect A', 'operation-a')).taskId, first.taskId)
  const second = await start('Inspect B')
  const third = await start('Inspect C')
  const fourth = await start('Inspect D')
  assert(first.status === 'running' && second.status === 'running' && third.status === 'running')
  assert.equal(fourth.status, 'queued')
  assert.equal(fetch.mock.callCount(), 3)

  const finish = (title: string) => {
    const stream = frames.get(title)!
    for (const event of [
      { type: 'step', id: 'call', name: 'read_workspace_text', status: 'pending', arguments: '/private' },
      { type: 'step', id: 'call', name: 'read_workspace_text', status: 'done' },
      { type: 'result', text: 'Verified findings' },
    ]) stream.enqueue(encoder.encode(JSON.stringify(event) + '\n'))
    stream.close()
  }
  finish('Inspect A')
  const ready = await tasks.handle(binding.agentId, { action: 'wait', taskId: first.taskId })
  assert.equal(ready.status, 'done')
  assert.equal(ready.result, 'Verified findings')
  assert.equal(fetch.mock.callCount(), 4)
  assert.deepEqual(tasks.outline(binding.agentId, String(first.taskId)), [
    { kind: 'tool-call', id: 'call', name: 'read_workspace_text', status: 'done' },
    { kind: 'subagent-result', text: 'Verified findings' },
  ])
  assert.equal(tasks.outline('other-bot', String(first.taskId)), undefined)
  assert.deepEqual(await tasks.handle('other-bot', { action: 'check', taskId: first.taskId }), { status: 'missing' })

  await tasks.handle(binding.agentId, { action: 'cancel', taskId: second.taskId })
  assert.equal((await tasks.handle(binding.agentId, { action: 'wait', taskId: second.taskId })).status, 'aborted')
  finish('Inspect C')
  finish('Inspect D')
  await tasks.handle(binding.agentId, { action: 'wait', taskId: third.taskId })
  await tasks.handle(binding.agentId, { action: 'wait', taskId: fourth.taskId })
  assert(publish.length >= 10 && publish.every(agentId => agentId === binding.agentId))
  assert.equal(statSync(join(root, binding.agentId, 'subagent-tasks.json')).mode & 0o777, 0o600)
  const reloaded = new BotSubagents(root, readBinding, () => undefined)
  assert.equal((await reloaded.handle(binding.agentId, { action: 'check', taskId: first.taskId })).result, 'Verified findings')
})

test('unfinished tasks from an earlier host are marked interrupted instead of rerun', t => {
  const root = mkdtempSync(join(tmpdir(), 'bot-subagents-restart-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, binding.agentId))
  const id = 'bot-subagent-00000000-0000-4000-8000-000000000001'
  writeFileSync(join(root, binding.agentId, 'subagent-tasks.json'), JSON.stringify([
    { subagentId: id, title: 'Interrupted', status: 'running', createdAtMs: 1, steps: [] },
  ]))
  const tasks = new BotSubagents(root, () => binding, () => undefined)
  assert.equal(tasks.list(binding.agentId)[0]?.status, 'aborted')
  assert.equal(tasks.outline(binding.agentId, id)?.length, 0)
})
