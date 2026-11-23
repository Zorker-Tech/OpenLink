import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BOT_PRIVATE_SNAPSHOT_SCRIPT, botSnapshotStore, parseBotSnapshotAction } from '../src/bot-private-snapshot.js'

test('Bot snapshots restore only private runtime data and save the current version first', { skip: process.platform !== 'linux' }, async context => {
  const root = await mkdtemp(join(tmpdir(), 'openlink-bot-snapshot-'))
  context.after(async () => { await rm(root, { recursive: true, force: true }) })
  const live = join(root, 'live')
  const other = join(root, 'other')
  const shared = join(root, 'project.txt')
  const store = join(root, 'store')
  const otherStore = join(root, 'other-store')
  const run = (action: string, id = '', target = live, destination = store) => JSON.parse(execFileSync('python3', [
    '-c', BOT_PRIVATE_SNAPSHOT_SCRIPT, target, destination, action, id,
  ], { encoding: 'utf8' }))
  await mkdir(join(live, 'artifacts'), { recursive: true })
  await mkdir(join(live, 'workspace'))
  await mkdir(other)
  await writeFile(shared, 'project file')
  await writeFile(join(other, 'conversation.jsonl'), 'other Bot')
  await writeFile(join(live, 'conversation.jsonl'), 'original conversation')
  await writeFile(join(live, 'workspace', 'note.md'), 'original private note')
  await writeFile(join(live, 'artifacts', 'report.txt'), 'original report')
  await writeFile(join(live, 'auth.json'), 'original runtime credentials')
  await writeFile(join(live, 'browser-capability.json'), 'original viewer binding')
  const created = run('create')
  assert.equal(created.status, 'ok')
  const snapshot = created.snapshots[0]
  assert.equal(snapshot.beforeRestore, false)
  assert(snapshot.bytes > 0)
  assert.deepEqual((await readdir(join(store, snapshot.id, 'data'))).sort(), ['artifacts', 'conversation.jsonl', 'workspace'])

  await writeFile(join(live, 'conversation.jsonl'), 'new conversation')
  await writeFile(join(live, 'workspace', 'note.md'), 'new private note')
  await writeFile(join(live, 'auth.json'), 'rotated runtime credentials')
  await writeFile(join(live, 'browser-capability.json'), 'new viewer binding')
  await writeFile(join(live, 'later.jsonl'), 'added after capture')
  assert.equal(run('restore', snapshot.id, other, otherStore).status, 'missing')

  const restored = run('restore', snapshot.id)
  assert.equal(restored.status, 'ok')
  const beforeRestore = restored.snapshots.find((item: { beforeRestore: boolean }) => item.beforeRestore)
  assert(beforeRestore)
  assert.equal(await readFile(join(live, 'conversation.jsonl'), 'utf8'), 'original conversation')
  assert.equal(await readFile(join(live, 'workspace', 'note.md'), 'utf8'), 'original private note')
  assert.equal(await readFile(join(live, 'artifacts', 'report.txt'), 'utf8'), 'original report')
  assert.equal(await readFile(join(live, 'auth.json'), 'utf8'), 'rotated runtime credentials')
  assert.equal(await readFile(join(live, 'browser-capability.json'), 'utf8'), 'new viewer binding')
  await assert.rejects(readFile(join(live, 'later.jsonl')), { code: 'ENOENT' })
  assert.equal(await readFile(shared, 'utf8'), 'project file')
  assert.equal(await readFile(join(other, 'conversation.jsonl'), 'utf8'), 'other Bot')

  assert.equal(run('restore', beforeRestore.id).status, 'ok')
  assert.equal(await readFile(join(live, 'later.jsonl'), 'utf8'), 'added after capture')
  assert.equal(run('delete', snapshot.id).status, 'ok')
  assert.equal(run('restore', snapshot.id).status, 'missing')
})

test('snapshot capture refuses symlinks and shared hardlinks in the selected data', { skip: process.platform !== 'linux' }, async context => {
  const root = await mkdtemp(join(tmpdir(), 'openlink-bot-snapshot-paths-'))
  context.after(async () => { await rm(root, { recursive: true, force: true }) })
  const live = join(root, 'live')
  const store = join(root, 'store')
  const outside = join(root, 'shared-secret')
  const entry = join(live, 'workspace', 'reference')
  await mkdir(join(live, 'workspace'), { recursive: true })
  await writeFile(outside, 'outside data')
  const run = (action: string) => JSON.parse(execFileSync('python3', ['-c', BOT_PRIVATE_SNAPSHOT_SCRIPT, live, store, action, ''], { encoding: 'utf8' }))
  await symlink(outside, entry)
  assert.deepEqual(run('create'), { status: 'invalid' })
  await rm(entry)
  await link(outside, entry)
  assert.deepEqual(run('create'), { status: 'invalid' })
  assert.deepEqual(run('list'), { status: 'ok', snapshots: [] })
  assert.equal(await readFile(outside, 'utf8'), 'outside data')
  assert.equal(parseBotSnapshotAction({ action: 'restore', id: '../escape' }), null)
  assert.notEqual(botSnapshotStore('project', 'user', 'workspace', 'bot-a'), botSnapshotStore('project', 'user', 'workspace', 'bot-b'))
})
