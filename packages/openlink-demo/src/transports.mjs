import { randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { desktopFrame, previewFrame } from './contract.mjs'

const browserPath = '/__openlink/demo/browser/'
const rfbPath = '/v1/desktop/gateway/sessions/demo'

function hex(value) {
  return Buffer.from(value.replace('#', ''), 'hex')
}

function startDesktopSocket(socket, desktop) {
  const { width, height } = desktop
  const name = Buffer.from(desktop.title)
  const hello = Buffer.alloc(24)
  hello.writeUInt16BE(width, 0)
  hello.writeUInt16BE(height, 2)
  hello.set([32, 24, 0, 1], 4)
  hello.writeUInt16BE(255, 8)
  hello.writeUInt16BE(255, 10)
  hello.writeUInt16BE(255, 12)
  hello.set([16, 8, 0], 14)
  hello.writeUInt32BE(name.length, 20)

  function frame(selected) {
    const header = Buffer.alloc(16)
    header.writeUInt16BE(1, 2)
    header.writeUInt16BE(width, 8)
    header.writeUInt16BE(height, 10)
    if (!selected) return Buffer.concat([header, desktopFrame])
    const data = Buffer.from(desktopFrame)
    const [red, green, blue] = hex(desktop.accent)
    for (let y = height - 12; y < height - 8; y += 1) {
      for (let x = Math.floor(width * .43); x < width * .57; x += 1) {
        data.set([blue, green, red, 0], (y * width + x) * 4)
      }
    }
    return Buffer.concat([header, data])
  }
  const frames = [frame(false), frame(true)]
  let initialized = false
  let selected = false
  let redraw = true
  let frameRequested = false
  let receivedVersion = false
  let receivedSecurity = false
  let buffer = Buffer.alloc(0)
  socket.send('RFB 003.008\n', { binary: true })
  socket.on('message', (data) => {
    buffer = Buffer.concat([buffer, data])
    while (buffer.length) {
      if (!receivedVersion) {
        if (buffer.length < 12) return
        buffer = buffer.subarray(12)
        receivedVersion = true
        socket.send(Buffer.from([1, 1]))
        continue
      }
      if (!receivedSecurity) {
        buffer = buffer.subarray(1)
        receivedSecurity = true
        socket.send(Buffer.alloc(4))
        continue
      }
      if (!initialized) {
        buffer = buffer.subarray(1)
        initialized = true
        socket.send(Buffer.concat([hello, name]))
        continue
      }
      const type = buffer[0]
      if (type === 2 && buffer.length < 4 || type === 6 && buffer.length < 8) return
      const lengths = { 0: 20, 2: type === 2 ? 4 + 4 * buffer.readUInt16BE(2) : 0, 3: 10, 4: 8, 5: 6, 6: type === 6 ? 8 + buffer.readUInt32BE(4) : 0 }
      const length = lengths[type]
      if (!length || length > 1024 * 1024) return socket.close(1002)
      if (buffer.length < length) return
      if (type === 5 && buffer[1] === 1 && !selected) {
        selected = true
        redraw = true
      }
      if (type === 5 && !buffer[1] && selected) {
        selected = false
        redraw = true
      }
      if (type === 3) {
        frameRequested = true
        if (buffer[1] === 0) redraw = true
      }
      if (frameRequested && redraw) {
        frameRequested = false
        redraw = false
        socket.send(frames[Number(selected)])
      }
      buffer = buffer.subarray(length)
    }
  })
}

export function createDemoTransports() {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
  const sessions = new Map()

  function createBrowser(state, input, origin) {
    const id = randomUUID()
    const fixture = state.data.preview
    const stream = input.surface === 'chromium-stream'
    const previewUrl = new URL('/__openlink/demo/preview/browser/', origin)
    const bridgeNonce = randomUUID()
    const page = { id: 'atlas-page', url: previewUrl.href, title: fixture.browser.title, loading: false, active: true, canGoBack: false, canGoForward: false }
    const session = {
      version: 1, id, ownerId: state.data.account.id, workspaceId: state.workspace.id,
      projectId: input.projectId ?? state.projects[0].id, surface: stream ? 'chromium-stream' : 'native-preview', status: 'ready',
      createdAt: state.data.createdAt, updatedAt: state.data.createdAt, expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      controlOwner: 'human', activePageId: page.id, pages: [page], previewUrl: previewUrl.href,
      viewport: { width: fixture.browser.width, height: fixture.browser.height, deviceScaleFactor: 1 },
      capabilities: { nativeDom: !stream, screencast: stream, componentInspection: true, downloads: false, uploads: false, dialogs: false, devtools: false },
    }
    const eventsUrl = origin.replace(/^http/, 'ws') + browserPath + id
    sessions.set(id, session)
    previewUrl.searchParams.set('session', id)
    previewUrl.searchParams.set('nonce', bridgeNonce)
    const connection = stream ? { eventsUrl } : { eventsUrl, previewUrl: previewUrl.href, bridgeNonce }
    return { session, connection, previewTarget: fixture.targets[0] }
  }

  function startBrowserSocket(socket, session) {
    let index = 0
    const send = (value) => socket.send(JSON.stringify(value))
    const emit = (event) => send({ type: 'event', payload: { version: 1, sessionId: session.id, sequence: ++index, timestamp: new Date().toISOString(), event } })
    const snapshot = () => send({ type: 'snapshot', payload: session, sequence: index })
    const cast = () => {
      if (session.surface !== 'chromium-stream') return
      emit({ type: 'page.screencast', pageId: session.activePageId, frameId: index + 1, mimeType: 'image/jpeg',
        data: previewFrame.toString('base64'), width: session.viewport.width, height: session.viewport.height, deviceScaleFactor: 1 })
    }
    socket.on('message', (bytes) => {
      let input
      try { input = JSON.parse(String(bytes)) } catch { return socket.close(1007) }
      if (input.type === 'subscribe') {
        snapshot()
        cast()
        return
      }
      if (input.type === 'ping') return send({ type: 'pong', nonce: input.nonce })
      if (input.type !== 'action' || !input.payload?.action) return
      const { actionId, action } = input.payload
      const page = session.pages[0]
      if (action.type === 'page.navigate' && typeof action.url === 'string') {
        // The preview stays on the fixture origin. Navigation does not fetch the open internet.
        try {
          const url = new URL(action.url, session.previewUrl)
          if (url.origin === new URL(session.previewUrl).origin && url.pathname.startsWith('/__openlink/demo/preview/browser/')) page.url = url.href
        } catch { /* Keep the last valid address. */ }
      }
      const result = { version: 1, actionId, sessionId: session.id, ok: true, page, pages: session.pages, activePageId: page.id }
      emit({ type: 'action.result', result })
      cast()
    })
  }

  return {
    createBrowser,
    removeBrowser(id) { sessions.delete(id) },
    reset() {
      for (const socket of sockets.clients) socket.close(1000)
      sessions.clear()
    },
    upgrade(request, socket, head, { origin, pathname }, state) {
      if (request.headers.origin !== origin || state.phase !== 'ready') return socket.destroy()
      if (pathname === rfbPath) return sockets.handleUpgrade(request, socket, head, (client) => startDesktopSocket(client, state.data.preview.desktop))
      const session = pathname.startsWith(browserPath) && sessions.get(pathname.slice(browserPath.length))
      if (!session) return socket.destroy()
      sockets.handleUpgrade(request, socket, head, (client) => startBrowserSocket(client, session))
    },
  }
}

export function desktopSessionUrl(origin) {
  const url = new URL('/__openlink/demo/preview/desktop', origin)
  url.searchParams.set('path', rfbPath)
  return url.toString()
}
