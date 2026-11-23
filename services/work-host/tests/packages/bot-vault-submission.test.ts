import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AccountVault } from '../../source/host/bot/account-vault.ts'
import type { BotRuntimeGateway } from '../../source/host/bot/bot-runtime-gateway.ts'
import { botVaultSubmission } from '../../source/host/bot/bot-vault-submission.ts'

const userId = '11111111-1111-4111-8111-111111111111'
const agentId = 'agent-one'
const botId = 'bot-one'
const workspaceId = 'workspace-one'

test('secure form submission uses the persisted site, applies owner scope, and sends the Worker only a receipt', async t => {
  const received: unknown[] = []
  let status = 202
  const worker = createServer((request, response) => {
    request.setEncoding('utf8')
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      received.push(JSON.parse(body))
      response.writeHead(status).end()
    })
  })
  await new Promise<void>(resolve => worker.listen(0, '127.0.0.1', resolve))
  t.after(() => worker.close())
  const address = worker.address()
  assert(address && typeof address !== 'string')
  const root = mkdtempSync(join(tmpdir(), 'work-host-vault-submission-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const vault = new AccountVault(root)
  const binding = { userId, botId, agentId, workspaceId, workerUrl: `http://127.0.0.1:${address.port}`, workerHeaders: {} }
  const gateway = { accountVault: vault, readBinding: id => id === agentId ? binding : null } as BotRuntimeGateway
  const question = (id: string) => ({ kind: 'send-message', message: { widget: { kind: 'bot-question', method: 'vault-login', id, title: 'Example account', origin: 'https://example.com' } } })
  const entries: object[] = [question('request-one')]
  const submit = botVaultSubmission(gateway, { read: async () => entries })
  const password = randomBytes(24).toString('hex')
  const request = { agentId, botId, userId, workspaceId, username: 'account', password, id: 'request-one', origin: 'https://wrong.example' }

  assert.deepEqual(await submit({ ...request, workspaceId: 'elsewhere' }), { outcome: 'unavailable' })
  assert.deepEqual(await submit({ ...request, userId: '22222222-2222-4222-8222-222222222222' }), { outcome: 'unavailable' })
  assert.deepEqual(await submit({ ...request, id: 'missing' }), { outcome: 'closed' })
  assert.deepEqual(await submit(request), { outcome: 'saved', resumed: true })
  assert.deepEqual(received, [{ id: 'request-one', vaultSaved: true }])
  const listing = vault.configure({ userId, action: 'list' }).logins
  assert.equal(listing?.length, 1)
  assert.equal(listing?.[0]?.origin, 'https://example.com')
  assert(!JSON.stringify(listing).includes(password))
  assert(!readFileSync(join(root, userId, 'logins.enc')).includes(Buffer.from(password)))

  entries.push({ kind: 'event', event: { type: 'confirmation-resolved', extensionUiId: 'request-one' } })
  assert.deepEqual(await submit(request), { outcome: 'saved', resumed: false })
  assert.equal(received.length, 1)

  status = 409
  entries.push(question('request-two'))
  assert.deepEqual(await submit({ ...request, id: 'request-two' }), { outcome: 'saved', resumed: false })
  assert.equal(vault.configure({ userId, action: 'list' }).logins?.length, 2)
})
