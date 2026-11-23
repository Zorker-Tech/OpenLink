import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AccountVault } from '../../source/host/bot/account-vault.ts'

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
