import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AccountVault } from '../../source/host/bot/account-vault.ts'
import { EncryptedStateStore } from '../../source/host/bot/bot-connector-store.ts'

const owner = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'

test('the account vault stores only encrypted login records and scopes edits by owner', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'work-host-vault-test-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const password = randomBytes(32).toString('hex')
  const vault = new AccountVault(root)
  const saved = vault.configure({ action: 'save', userId: owner, name: 'Documentation', origin: 'https://example.com/signin', username: 'alice', password })
  assert('logins' in saved && saved.logins?.length === 1)
  const login = saved.logins[0]!
  assert.equal(login.origin, 'https://example.com')
  assert.equal(Object.hasOwn(login, 'password'), false)
  const cipher = readFileSync(join(root, owner, 'logins.enc'))
  assert(!cipher.includes(Buffer.from(password)))
  assert.deepEqual(vault.configure({ action: 'list', userId: other }), { logins: [] })
  assert.deepEqual(vault.configure({ action: 'remove', userId: other, id: login.id }), { error: 'VAULT_LOGIN_NOT_FOUND' })
  assert.deepEqual(vault.configure({ action: 'save', userId: owner, id: login.id, name: login.name, origin: 'https://different.example', username: 'alice' }), { error: 'INVALID_VAULT_LOGIN' })
  const reloaded = new AccountVault(root)
  assert.deepEqual(reloaded.configure({ action: 'list', userId: owner }), { logins: [login] })
  assert('logins' in reloaded.configure({ ...login, action: 'save', userId: owner, name: 'Renamed' }))

  mkdirSync(join(root, other), { recursive: true })
  writeFileSync(join(root, other, 'logins.enc'), cipher)
  assert.throws(() => reloaded.configure({ action: 'list', userId: other }))
  assert.deepEqual(reloaded.configure({ action: 'remove', userId: owner, id: login.id }), { logins: [] })
})

test('a vault grant binds an unchanged HTTPS login to one owned Bot and workspace', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'work-host-vault-grant-test-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const vault = new AccountVault(root)
  const botId = '33333333-3333-4333-8333-333333333333'
  const workspaceId = '44444444-4444-4444-8444-444444444444'
  const binding = { userId: owner, botId, workspaceId }
  const origin = 'https://example.com:8443'
  const save = { action: 'save', userId: owner, name: 'Site', origin, username: 'alice', password: 'fixture-secret' }
  const login = vault.configure(save).logins?.[0]
  assert(login)
  const grant = { action: 'grant', ...binding, id: login.id, origin, updatedAt: login.updatedAt }
  assert.equal(login.authorizedBotIds, undefined)
  assert.deepEqual(vault.configure({ ...grant, updatedAt: login.updatedAt - 1 }), { error: 'VAULT_LOGIN_CHANGED' })
  assert.deepEqual(vault.configure({ ...grant, userId: other }), { error: 'VAULT_LOGIN_NOT_FOUND' })
  const granted = vault.configure(grant).logins?.[0]
  assert.deepEqual(granted?.authorizedBotIds, [botId])
  assert(!Object.hasOwn(granted!, 'password'))
  assert.deepEqual(vault.configure(grant).logins?.[0]?.authorizedBotIds, [botId])
  const stored = new EncryptedStateStore(join(root, 'vault.key'))
    .read<{ grants?: Array<{ botId: string; workspaceId: string }> }[]>(join(root, owner, 'logins.enc'), `account-vault:${owner}`, [])
  assert.deepEqual(stored[0]?.grants, [{ botId, workspaceId }])
  assert.deepEqual(new AccountVault(root).configure({ action: 'list', userId: owner }).logins, [granted])
  for (const changedOrigin of ['https://example.com', 'https://sub.example.com:8443', 'http://example.com:8443', origin + '/signin']) {
    assert.deepEqual(vault.configure({ ...grant, origin: changedOrigin }), { error: 'VAULT_LOGIN_CHANGED' })
  }

  const rotated = vault.configure({ ...save, id: login.id, password: 'rotated-fixture' }).logins?.[0]
  assert.deepEqual(rotated?.authorizedBotIds, [botId])
  const edited = vault.configure({ ...save, id: login.id, username: 'bob' }).logins?.[0]
  assert.equal(edited?.authorizedBotIds, undefined)
  assert.deepEqual(vault.configure({ ...grant, updatedAt: rotated?.updatedAt }), { error: 'VAULT_LOGIN_CHANGED' })
  assert.deepEqual(vault.configure({ ...grant, updatedAt: edited?.updatedAt }).logins?.[0]?.authorizedBotIds, [botId])
  assert.deepEqual(vault.configure({ action: 'revoke', userId: owner, id: login.id, botId }).logins?.[0]?.authorizedBotIds, undefined)

  const insecure = vault.configure({ ...save, origin: 'http://example.com' }).logins?.[0]
  assert(insecure)
  assert.deepEqual(vault.configure({ ...grant, id: insecure.id, origin: insecure.origin, updatedAt: insecure.updatedAt }), { error: 'INVALID_VAULT_REQUEST' })
})
