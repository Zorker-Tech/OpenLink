import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BotConnectors } from '../../source/host/bot/bot-connectors.ts'
import { BotConnectorStore, type ChannelConnection } from '../../source/host/bot/bot-connector-store.ts'
import { readBotChannelEvent } from '../../source/host/bot/bot-channel-events.ts'
import { botMcpUrl } from '../../source/host/bot/bot-mcp-client.ts'

const botId = '11111111-1111-4111-8111-111111111111'

test('MCP settings are per Bot, and credentials stay encrypted and out of settings responses', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'work-host-connector-test-'))
  t.after(() => rmSync(directory, { force: true, recursive: true }))
  const root = join(directory, 'agents')
  const connectors = new BotConnectors(new BotConnectorStore(root))
  const credential = randomBytes(32).toString('hex')
  const input = { agentId: 'agent-one', botId }
  const config = {
    ...input, action: 'save-mcp', name: 'Documentation', url: 'https://example.com/mcp',
    credentialHeader: 'Authorization', credential,
  }

  const result = await connectors.configure(config)
  assert('settings' in result)
  const [connection] = result.settings.mcp
  assert(connection?.hasCredential && !JSON.stringify(result).includes(credential))
  assert(!readFileSync(join(root, 'agent-one', 'bot-connectors.enc')).includes(Buffer.from(credential)))

  const restored = new BotConnectorStore(root)
  assert.equal(restored.read('agent-one').mcp[0]?.credential, credential)
  assert.deepEqual(restored.read('agent-two').mcp, [])
  await connectors.configure({ ...config, id: connection.id, url: 'https://other.example.com/mcp', credential: undefined })
  assert.equal(restored.read('agent-one').mcp[0]?.credential, undefined)
  await connectors.configure({ ...input, action: 'remove-mcp', id: connection.id })
  assert.deepEqual(restored.read('agent-one').mcp, [])
})

test('Slack verifies URL challenges, filters events by channel and rejects expired signatures', () => {
  const now = 1_795_000_000_000
  const timestamp = String(now / 1000)
  const channel: ChannelConnection = {
    provider: 'slack', eventType: 'app_mention', scope: 'C0123456789',
    instruction: 'Summarize the message.', secret: randomBytes(32).toString('hex'),
  }
  function read(value: object, at = now) {
    const body = Buffer.from(JSON.stringify(value))
    const signature = 'v0=' + createHmac('sha256', channel.secret).update('v0:' + timestamp + ':').update(body).digest('hex')
    return readBotChannelEvent(channel, body, { timestamp, signature }, at)
  }
  assert.deepEqual(read({ type: 'url_verification', challenge: 'challenge' }), { outcome: 'challenge', challenge: 'challenge' })
  const event = { type: 'app_mention', channel: channel.scope, user: 'U123', text: 'Hello' }
  assert.equal(read({ type: 'event_callback', event }).outcome, 'event')
  assert.equal(read({ type: 'event_callback', event: { ...event, channel: 'C0234567890' } }).outcome, 'ignored')
  assert.equal(read({ type: 'event_callback', event: { ...event, bot_id: 'B001' } }).outcome, 'ignored')
  assert.equal(read({ type: 'event_callback', event: { ...event, type: 'message' } }).outcome, 'ignored')
  assert.equal(read({ type: 'event_callback', event }, now + 301_000).outcome, 'unauthorized')
})

test('MCP endpoints reject embedded credentials, local addresses and URL secrets', () => {
  for (const endpoint of ['http://example.com/mcp', 'https://127.0.0.1/', 'https://hostname.local/', 'https://example.com/?token=value', 'https://user:pass@example.com/']) {
    assert.equal(botMcpUrl(endpoint), null)
  }
  assert.equal(botMcpUrl('https://example.com/mcp')?.pathname, '/mcp')
})
