import { request } from 'node:https'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { resolveChecked } from '../../shared/node/egress-tunnel/egress-target-policy.ts'
import type { McpConnection } from './bot-connector-store.ts'

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

export function botMcpUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port) return null
    if (!url.hostname.includes('.') || isIP(url.hostname) || url.hostname.endsWith('.local')) return null
    return url
  } catch {
    return null
  }
}

function mcpFetch(origin: string, deadline: AbortSignal) {
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = botMcpUrl(input.toString())
    if (url === null || url.origin !== origin) throw new Error('MCP_ADDRESS_NOT_ALLOWED')
    const signal = init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline
    let address = await resolveChecked(url.hostname, false)
    if (address === null && process.env.OPENLINK_WORK_HOST_ALLOW_MCP_FAKE_IP === '1') {
      const resolved = await lookup(url.hostname, { all: true, family: 4 })
      address = resolved.find(entry => /^198\.(18|19)\./.test(entry.address))?.address ?? null
    }
    signal.throwIfAborted()
    if (address === null) throw new Error('MCP_ADDRESS_NOT_ALLOWED')

    return new Promise<Response>((resolve, reject) => {
      const upstream = request(url, {
        method: init?.method,
        headers: Object.fromEntries(new Headers(init?.headers)),
        signal,
        agent: false,
        lookup: (_hostname, options, callback) => {
          const family = isIP(address)
          if (options.all) callback(null, [{ address, family }])
          else callback(null, address, family)
        },
      }, (response) => {
        const status = response.statusCode ?? 502
        if (status >= 300 && status < 400) {
          response.destroy()
          reject(new Error('MCP_REDIRECT_NOT_ALLOWED'))
          return
        }
        let totalBytes = 0
        const body = Readable.toWeb(response).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            totalBytes += chunk.byteLength
            if (totalBytes > MAX_RESPONSE_BYTES) controller.error(new Error('MCP_RESPONSE_TOO_LARGE'))
            else controller.enqueue(chunk)
          },
        }))
        const headers = new Headers()
        for (const [name, value] of Object.entries(response.headers)) {
          if (Array.isArray(value)) value.forEach(item => headers.append(name, item))
          else if (value !== undefined) headers.set(name, value)
        }
        if (status === 204 || status === 205) {
          void body.cancel().catch(() => undefined)
          resolve(new Response(null, { status, headers }))
        } else resolve(new Response(body, { status, headers }))
      })
      upstream.on('error', reject)
      upstream.end(typeof init?.body === 'string' ? init.body : undefined)
    })
  }
}

export async function withBotMcp<T>(connection: McpConnection, operation: (client: Client) => Promise<T>): Promise<T> {
  const url = botMcpUrl(connection.url)
  if (!url) throw new Error('MCP_ADDRESS_NOT_ALLOWED')
  const client = new Client({ name: 'OpenLink', version: '1.0.0' })
  const signal = AbortSignal.timeout(15_000)
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: mcpFetch(url.origin, signal),
    requestInit: connection.credential
      ? { headers: { [connection.credentialHeader]: connection.credential } }
      : {},
  })

  try {
    await client.connect(transport as Parameters<Client['connect']>[0], { signal })
    return await operation(client)
  } finally {
    await transport.terminateSession().catch(() => undefined)
    await client.close().catch(() => undefined)
  }
}
