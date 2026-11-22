import { fileURLToPath } from 'node:url'
import { startGateway } from '../../../desktop/src/main/gateway.mjs'
import { createDemoRuntime } from './server.mjs'

const port = Number(process.env.OPENLINK_DEMO_WEB_PORT ?? 43129)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('OPENLINK_DEMO_WEB_PORT must be a valid port')
const demo = createDemoRuntime()
const gateway = await startGateway({
  rendererDir: fileURLToPath(new URL('../../../desktop/out/demo-renderer/', import.meta.url)),
  port,
  profile: { id: 'demo-web', kind: 'local' },
  demo,
})

process.once('SIGINT', close)
process.once('SIGTERM', close)
async function close() {
  demo.close()
  await gateway.close()
}

console.log(`OpenLink Web Demo · ${gateway.origin}`)
