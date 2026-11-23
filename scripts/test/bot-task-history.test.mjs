import assert from 'node:assert/strict'
import test from 'node:test'
import { projectBotTasks, projectBotTaskSteps, projectBotTaskDetails } from '../../lib/bot-task-history.ts'
import { botUpdatesFromWorkHostFrame } from '../../lib/bot-work-host-stream.ts'

test('combines delegated tasks and durable runs without exposing private command or tool details', () => {
  const tasks = projectBotTasks({
    async: [
      { kind: 'shell', id: 'cmd', status: 'running', label: 'Raw command argument', detail: 'Sensitive stdout', startedAtMs: 30 },
      { kind: 'subagent', id: 'child', status: 'running', label: 'Check the timeline', startedAtMs: 10 },
      { kind: 'unknown', id: 'ignore', status: 'running' },
    ],
    subagents: [{ subagentId: 'child', status: 'done', title: 'Checked the timeline', startedAtMs: 10, transcriptPath: '/private/local' }],
    routines: [{ id: 'daily', name: 'Daily review', prompt: 'Private instructions', runs: [
      { id: 'run', trigger: 'schedule', status: 'error', startedAt: 40, finishedAt: 50, detail: 'Private stderr' },
    ] }],
    proactive: {
      activeRun: { startedAtMs: 100 },
      nominations: [{ id: 'nomination', task: 'Watch the workspace', createdAt: 110 }],
      ledger: [
        { id: 'recent', decision: 'woke', outcome: 'acted', candidate: { title: 'Checked the release' }, createdAt: 80, messageCount: 2 },
        { id: 'skip', decision: 'skipped', createdAt: 65 },
      ],
    },
  })
  assert.deepEqual(tasks.map(({ id, status }) => [id, status]), [
    ['proactive:running', 'running'], ['command:cmd', 'running'], ['proactive:nomination:nomination', 'queued'],
    ['proactive:recent', 'completed'], ['proactive:skip', 'skipped'], ['routine:daily:run', 'failed'], ['subagent:child', 'completed'],
  ])
  assert.equal(tasks.find(task => task.id === 'proactive:recent').messageCount, 2)
  assert.equal(tasks.find(task => task.id === 'routine:daily:run').trigger, 'schedule')
  assert.equal(tasks.find(task => task.id === 'subagent:child').subagentId, 'child')
  assert.doesNotMatch(JSON.stringify(tasks), /Raw command|Sensitive stdout|Private instructions|Private stderr|\/private\/local/)
})

test('subagent details show only tool identifiers and statuses', () => {
  assert.deepEqual(projectBotTaskSteps([
    { kind: 'thinking', text: 'Private reasoning' },
    { kind: 'assistant-text', text: 'Draft response' },
    { kind: 'tool-call', name: 'readfile', status: 'done', summary: '/private/file', args: {} },
    { kind: 'tool-call', name: 'bash', status: 'pending', summary: 'Private command' },
    { kind: 'tool-call', name: 'bad name /private/path', status: 'done' },
    { kind: 'tool-call', name: 'compute', status: 'failed' },
  ]), [
    { name: 'readfile', status: 'completed' },
    { name: 'bash', status: 'running' },
    { name: 'compute', status: 'failed' },
  ])
})

test('subagent results only come from the completed result record', () => {
  assert.deepEqual(projectBotTaskDetails([
    { kind: 'assistant-text', text: 'Draft output' },
    { kind: 'subagent-result', text: 'Verified findings' },
  ]), { steps: [], result: 'Verified findings' })
})

test('task events invalidate a snapshot without forwarding their payloads', () => {
  for (const channel of ['subagents', 'async-tasks', 'automations']) {
    assert.deepEqual(botUpdatesFromWorkHostFrame({ channel, payload: { secret: 'unfiltered' } }), [{ type: 'tasks-changed' }])
  }
})
