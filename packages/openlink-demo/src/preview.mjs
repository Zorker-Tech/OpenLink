const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]))

function fixtureBridge() {
  const params = new URLSearchParams(location.search)
  const sessionId = params.get('session')
  const nonce = params.get('nonce')
  const channel = 'openlink.browser.inspector'
  if (!sessionId || !nonce || window === parent) return
  const origin = new URL(location.href).origin
  let enabled = false
  let last = null
  const send = (payload) => parent.postMessage({ version: 1, channel, sessionId, nonce, payload }, origin)

  addEventListener('message', (event) => {
    const input = event.data
    if (event.source !== parent || event.origin !== origin || input?.channel !== channel || input.sessionId !== sessionId || input.nonce !== nonce) return
    if (input.payload?.type === 'inspect.start') enabled = true
    else if (input.payload?.type === 'inspect.stop') {
      enabled = false
      last?.removeAttribute('data-inspected')
      last = null
    }
  })
  function report(event, type) {
    const target = event.target.closest('[data-demo-element]')
    if (!enabled || !target) return
    const { x, y, width, height } = target.getBoundingClientRect()
    const selector = '#' + target.id
    const element = {
      ref: selector, selector, tagName: target.tagName.toLowerCase(), text: target.textContent.trim().slice(0, 200),
      viewport: { width: innerWidth, height: innerHeight }, bounds: { x, y, width, height }, attributes: { id: target.id },
    }
    if (last !== target) {
      last?.removeAttribute('data-inspected')
      target.setAttribute('data-inspected', '')
      last = target
    }
    send({ type, element })
    if (type === 'inspect.selected') event.preventDefault()
  }
  document.addEventListener('pointerover', (event) => report(event, 'inspect.hover'))
  document.addEventListener('click', (event) => report(event, 'inspect.selected'), true)
  send({ type: 'bridge.ready', url: location.href, title: document.title })
}

export function previewDocument(state, pathname, prefix) {
  if (!pathname.startsWith(prefix + 'browser')) return null
  const { browser } = state.data.preview
  const tasks = state.data.database.tables.map(({ name }, index) => `<li id="table-${index}" data-demo-element>${escape(name)} <span>Ready</span></li>`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(browser.title)}</title><style>
    body{margin:0;background:#f4f1eb;color:#253c37;font:16px system-ui,sans-serif}header{border-bottom:1px solid #cecfc5;padding:18px clamp(16px,6vw,56px);display:flex;justify-content:space-between;align-items:center}
    main{max-width:760px;margin:clamp(28px,9vw,84px) auto;padding:0 22px}
    h1{font:clamp(33px,7vw,66px)/1.02 Georgia,serif;margin:.4em 0;letter-spacing:-.04em}p{line-height:1.6;color:#56615a}
    small{letter-spacing:.14em;text-transform:uppercase}details{margin-top:32px;border:1px solid #c9cdc2;padding:18px 20px;background:#fffef9;border-radius:12px}
    summary{cursor:pointer;font-weight:600}ul{list-style:none;padding:0}li{display:flex;justify-content:space-between;padding:11px 0;border-bottom:1px solid #dfdfd6}li:last-child{border:0}li span{color:#35725a}
    [data-inspected]{outline:2px solid #469378;outline-offset:2px}
    </style></head><body><header id="project-header" data-demo-element><strong>Atelier North</strong><span>Release workspace</span></header>
    <main><small>Atlas Studio</small><h1 id="dashboard-title" data-demo-element>${escape(browser.title)}</h1><p id="release-description" data-demo-element>Review the release data and checklist before sharing the workspace.</p>
    <details open><summary id="release-data" data-demo-element>Release data</summary><ul>${tasks}</ul></details></main>
    <script>(${fixtureBridge.toString()})();</script></body></html>`
}
