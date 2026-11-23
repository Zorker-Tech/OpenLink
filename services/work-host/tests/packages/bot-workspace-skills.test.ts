import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BotWorkspaceSkills } from '../../source/host/skills/bot-workspace-skills.ts'
import { BotWorkflowStore } from '../../source/host/workflows/bot-workflow-store.ts'
import { parseWorkspaceSkillAction, workspaceSkillSource } from '../../source/shared/workspace-skills.ts'

test('workspace skill publication, reviewed installation, version sync and withdrawal', () => {
  const root = mkdtempSync(join(tmpdir(), 'openlink-workspace-skills-'))
  try {
    const agents = join(root, 'agents')
    const workspaceLibrary = join(root, 'catalog')
    const catalog = new BotWorkspaceSkills(workspaceLibrary, agents)
    const author = { userId: 'author', workspaceId: 'engineering', agentId: 'agent-a', botName: 'Build Bot' }
    const member = { userId: 'member', workspaceId: 'engineering', agentId: 'agent-b', botName: 'Review Bot' }
    const outsider = { userId: 'outsider', workspaceId: 'support', agentId: 'agent-c', botName: 'Support Bot' }
    const source = new BotWorkflowStore(join(agents, author.agentId), 'skills')
    const receiver = new BotWorkflowStore(join(agents, member.agentId), 'skills')
    const body = 'Write the release summary from the approved notes.'
    const saved = source.change({ action: 'create', name: 'Release summary', description: 'Summarize releases.', body })
    assert.equal(saved.status, 'ok')
    const sourceId = saved.workflows[0]!.id
    const publication = catalog.apply(author, { action: 'publish', id: sourceId })
    assert.equal(publication.status, 'ok')
    const { id, version } = publication.skills[0]!
    assert.equal(source.get(sourceId)?.body, body)
    assert.equal(Object.hasOwn(publication.skills[0]!, 'owner'), false)
    assert.equal(Object.hasOwn(publication.skills[0]!, 'body'), false)
    assert.deepEqual(catalog.apply(outsider, { action: 'list' }), { status: 'ok', skills: [] })
    assert.deepEqual(catalog.apply(outsider, { action: 'preview', id }), { status: 'not-found' })
    assert.deepEqual(catalog.apply(member, { action: 'withdraw', id }), { status: 'forbidden' })
    const preview = new BotWorkspaceSkills(workspaceLibrary, agents).apply(member, { action: 'preview', id })
    assert.equal(preview.status, 'ok')
    assert.equal(preview.instructions, body)
    assert.equal(preview.skills[0]?.owned, false)

    const installed = catalog.apply(member, { action: 'install', id, version })
    assert.equal(installed.status, 'ok')
    const local = installed.privateSkills?.[0]
    assert.ok(local)
    assert.deepEqual(workspaceSkillSource(local.sourceRef), { id, version })
    assert.equal(receiver.get(local.id)?.body, body)
    assert.equal(receiver.enabledSkills()[0]?.id, local.id)
    assert.deepEqual(catalog.apply(member, { action: 'install', id, version }), installed)
    assert.deepEqual(receiver.change({ action: 'update', id: local.id, name: 'Edited', description: 'Local edit', body: 'Local edit' }), { status: 'invalid' })
    assert.deepEqual(catalog.apply(member, { action: 'publish', id: local.id }), { status: 'invalid' })

    receiver.change({ action: 'enable', id: local.id, enabled: false })
    const revisedBody = 'Write the summary and attach the signed release manifest.'
    source.change({ action: 'update', id: sourceId, name: 'Release summary', description: 'Summarize releases.', body: revisedBody })
    const revised = catalog.apply(author, { action: 'publish', id: sourceId })
    assert.equal(revised.status, 'ok')
    assert.equal(revised.skills[0]?.id, id)
    const revision = revised.skills[0]!.version
    assert.notEqual(revision, version)
    assert.deepEqual(catalog.apply(member, { action: 'install', id, version }), { status: 'conflict' })
    const synchronized = catalog.apply(member, { action: 'install', id, version: revision })
    assert.equal(synchronized.status, 'ok')
    assert.equal(synchronized.skills[0]?.localVersion, revision)
    assert.equal(synchronized.privateSkills?.length, 1)
    assert.equal(receiver.get(local.id)?.body, revisedBody)
    assert.equal(receiver.get(local.id)?.isEnabledForAgent, false)

    assert.deepEqual(catalog.apply(author, { action: 'withdraw', id }), { status: 'ok', skills: [] })
    assert.deepEqual(catalog.apply(member, { action: 'install', id, version: revision }), { status: 'not-found' })
    assert.equal(receiver.get(local.id)?.body, revisedBody)
    assert.equal(source.get(sourceId)?.body, revisedBody)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('only valid workspace skill identifiers and reviewed versions are accepted', () => {
  const id = 'a'.repeat(32)
  assert.equal(parseWorkspaceSkillAction({ action: 'preview', id: '../outside' }), null)
  assert.equal(parseWorkspaceSkillAction({ action: 'install', id }), null)
  assert.equal(parseWorkspaceSkillAction({ action: 'publish', id: 'folder/nested' }), null)
  assert.deepEqual(parseWorkspaceSkillAction({ action: 'install', id, version: id, userId: 'ignored' }), { action: 'install', id, version: id })
})
