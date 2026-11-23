import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createVaultChromeService } from '../desktop/vault-chrome.mjs'

const executable = process.env.OPENLINK_TEST_CHROME
assert(executable, 'Set OPENLINK_TEST_CHROME to the Chromium test executable')

const root = await mkdtemp(join(tmpdir(), 'openlink-vault-chrome-test-'))
let closeVault
let site
try {
  const certPath = join(root, 'certificate.pem')
  const keyPath = join(root, 'key.pem')
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-out', certPath, '-keyout', keyPath,
  ], { stdio: 'ignore' })
  const cert = await readFile(certPath)
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(spki).digest('base64')

  let origin
  let alternateOrigin
  const observations = []
  let actualSubmits = 0
  site = createServer({ cert, key: await readFile(keyPath) }, async (req, res) => {
    const url = new URL(req.url, origin)
    if (url.pathname === '/redirect') {
      res.writeHead(302, { location: alternateOrigin + '/login' }).end()
      return
    }
    if (url.pathname === '/report') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      observations.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      res.writeHead(204).end()
      return
    }
    if (url.pathname === '/submit') {
      actualSubmits++
      res.writeHead(204).end()
      return
    }
    const formAction = url.pathname === '/cross-form' ? alternateOrigin + '/submit' : '/submit'
    const autocomplete = url.pathname === '/signup' ? 'new-password' : 'current-password'
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'profile=visited; Path=/; Secure; Max-Age=600' }).end(
      '<form method="POST" action="' + formAction + '">' +
      '<input id="user" type="email" autocomplete="username">' +
      '<input id="password" type="password" autocomplete="' + autocomplete + '"></form>' +
      '<script>' +
      'password.addEventListener("change", () => fetch("/report", {method:"POST", body:JSON.stringify({' +
      'username: document.getElementById("user").value, password: document.getElementById("password").value,' +
      'host: location.hostname, profileWasNew: ' + (req.headers.cookie !== 'profile=visited') +
      '})}));' +
      '</script>',
    )
  })
  await new Promise(resolve => site.listen(0, resolve))
  origin = 'https://127.0.0.1:' + site.address().port
  alternateOrigin = 'https://localhost:' + site.address().port
  const socket = join(root, 'private', 'fill.sock')
  const profiles = join(root, 'profiles')
  const options = {
    executable, socket, profiles,
    chromeArgs: ['--headless', '--no-sandbox', '--ignore-certificate-errors-spki-list=' + pin],
    chromeEnv: { ...process.env, HOME: root },
  }
  closeVault = await createVaultChromeService(options)
  assert.equal((await stat(socket)).mode & 0o777, 0o600)
  const botId = '11111111-1111-4111-8111-111111111111'
  const secondBot = '22222222-2222-4222-8222-222222222222'
  const username = 'site-fixture@example.test'
  const password = 'test-password-"' + 'with symbols'
  const fill = (path, overrides = {}) => new Promise((resolve, reject) => {
    const payload = JSON.stringify({ botId, origin, url: origin + path, username, password, ...overrides })
    const outgoing = request({
      socketPath: socket, path: '/fill', method: 'POST',
      headers: { 'content-type': 'application/json' },
    }, async response => {
      const chunks = []
      for await (const chunk of response) chunks.push(chunk)
      const result = Buffer.concat(chunks).toString('utf8')
      assert(!result.includes(password) && !result.includes(username))
      resolve(JSON.parse(result).outcome)
    })
    outgoing.on('error', reject)
    outgoing.setTimeout(20_000, () => outgoing.destroy(new Error('Vault test timed out')))
    outgoing.end(payload)
  })

  assert.equal(await fill('/login', { url: alternateOrigin + '/login' }), 'invalid')
  assert.equal(await fill('/redirect'), 'page-changed')
  assert.equal(await fill('/cross-form'), 'form-unavailable')
  assert.equal(await fill('/signup'), 'form-unavailable')
  assert.deepEqual(observations, [])
  assert.equal(await fill('/login'), 'filled')
  assert.equal(await fill('/login?second', { botId: secondBot }), 'filled')
  for (let attempt = 0; observations.length < 2 && attempt < 30; attempt++) await delay(100)
  assert.equal(observations.length, 2)
  assert(observations.every(value => value.username === username && value.password === password && value.host === '127.0.0.1'))
  assert.equal(observations[1].profileWasNew, true)
  await closeVault()
  closeVault = await createVaultChromeService(options)
  assert.equal(await fill('/login?reopened'), 'filled')
  for (let attempt = 0; observations.length < 3 && attempt < 30; attempt++) await delay(100)
  assert.equal(observations[2]?.profileWasNew, false)
  assert.equal(actualSubmits, 0)
  assert.deepEqual((await readdir(profiles)).sort(), [botId, secondBot])
  console.log('Chrome filled only the verified HTTPS form and kept each Bot in its own profile.')
} finally {
  await closeVault?.()
  if (site) await new Promise(resolve => site.close(resolve))
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 125 })
}
