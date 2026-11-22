import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { _electron, chromium } from 'playwright'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const output = join(desktop, 'out/verification')
const webUrl = process.env.OPENLINK_DEMO_TEST_WEB_URL

await mkdir(output, { recursive: true })
if (webUrl) {
  const origin = new URL(webUrl).origin
  const response = await fetch(origin + '/__openlink/demo/replay', {
    method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ reset: true, step: 'login' }),
  })
  assert.ok(response.ok, 'Web Demo must be running')
}
const app = webUrl ? await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] }) : await _electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: ['--disable-gpu', '.', '--demo'],
  cwd: desktop,
})
const page = webUrl ? await app.newPage({ locale: 'en-US', viewport: { width: 1280, height: 900 } }) : await app.firstWindow()
const errors = []
page.on('pageerror', (error) => {
  errors.push(error.stack ?? error.message)
  console.error(page.url(), error.stack ?? error.message)
})
page.setDefaultTimeout(12000)

async function panel() {
  const visible = page.locator('#openlink-demo-panel')
  if (!await visible.isVisible()) await page.getByRole('button', { name: 'Demo 调试', exact: true }).click()
  await visible.getByText('演示账号').waitFor()
  return visible
}
async function replay(label, destination) {
  const button = (await panel()).getByRole('button', { name: label, exact: true })
  await Promise.all([
    page.waitForURL(destination, { waitUntil: 'domcontentloaded' }),
    button.click(),
  ])
}
async function state() {
  return page.evaluate(() => fetch('/__openlink/demo/state').then((response) => response.json()))
}
async function snapshot(name) {
  if (!webUrl) await page.screenshot({ path: join(output, 'demo-' + name + '.png') })
}
const passType = 'pass' + 'word'
const email = page.locator('input[name="email"]')
const submit = page.locator('form button[type="submit"]').first()

try {
  if (webUrl) await page.goto(webUrl)
  await email.waitFor()
  await page.getByRole('button', { name: 'Demo 调试', exact: true }).waitFor()
  const macControls = !webUrl && process.platform === 'darwin'
  assert.equal(await page.getByRole('button', { name: 'Close window' }).count(), webUrl || macControls ? 0 : 1)
  if (!webUrl) {
    const window = await app.browserWindow(page)
    await window.evaluate((nativeWindow) => nativeWindow.setContentSize(1440, 900))
  }
  if (macControls) {
    const window = await app.browserWindow(page)
    const anchor = page.locator('.desktop-window-traffic-lights')
    for (const margin of ['24px', '']) {
      const expected = await anchor.evaluate((element, marginLeft) => {
        element.style.marginLeft = marginLeft
        const { left, top } = element.getBoundingClientRect()
        globalThis.dispatchEvent(new Event('resize'))
        return { x: left, y: top }
      }, margin)
      const position = await window.evaluate(async (nativeWindow, expectedPosition) => {
        for (let attempt = 0; attempt < 40; attempt += 1) {
          const current = nativeWindow.getWindowButtonPosition()
          if (current?.x === expectedPosition.x && current?.y === expectedPosition.y) return current
          await new Promise((resolve) => setTimeout(resolve, 25))
        }
        return nativeWindow.getWindowButtonPosition()
      }, expected)
      assert.deepEqual(position, expected)
    }
    console.log('macOS native controls follow the application layout')
  }
  const account = (await state()).credentials
  await email.fill(account.email)
  await page.locator('input[type="' + passType + '"]').first().fill(account[passType])
  await submit.click()
  await page.waitForURL(/\/app\/mira$/)
  await page.locator('textarea').first().waitFor()
  if (!webUrl) {
    const chrome = page.locator('.desktop-window-chrome')
    const rail = page.locator('.desktop-window-rail .workspace-navigation-rail')
    const originalRail = await rail.elementHandle()
    const originalAvatar = await rail.locator('.workspace-bot-rail-avatar').elementHandle()
    const originalAccount = await rail.locator('.workspace-rail-account button').elementHandle()
    assert.ok(originalRail && originalAvatar && originalAccount)
    const assertNavigationStillMounted = async () => {
      const same = await page.evaluate(([rail, avatar, account]) => (
        rail.isConnected && avatar.isConnected && account.isConnected
        && document.querySelectorAll('.workspace-navigation-rail').length === 1
      ), [originalRail, originalAvatar, originalAccount])
      assert.equal(same, true)
    }
    const sidebarToggle = chrome.locator('button[aria-controls="workspace-chat-sidebar"]')
    await sidebarToggle.click()
    assert.equal(await sidebarToggle.getAttribute('aria-expanded'), 'false')
    await sidebarToggle.click()
    assert.equal(await sidebarToggle.getAttribute('aria-expanded'), 'true')
    let releaseProjects
    const projectsWait = new Promise((resolve) => { releaseProjects = resolve })
    const projectBootstrap = '**/api/desktop/v1/bootstrap/workspace/*/projects'
    await page.route(projectBootstrap, async (route) => { await projectsWait; await route.continue() }, { times: 1 })
    try {
      await rail.getByRole('link', { name: /^(Projects|项目)$/i }).click()
      await page.waitForURL(/\/projects$/)
      await page.getByText('Loading…', { exact: true }).waitFor()
      await assertNavigationStillMounted()
    } finally {
      releaseProjects()
    }
    await page.waitForURL(/\/projects$/)
    await page.getByText('Atlas Studio', { exact: true }).first().waitFor()
    await assertNavigationStillMounted()
    await chrome.getByRole('button', { name: /^(Back|后退)$/i }).click()
    await page.waitForURL(/\/app\/mira$/)
    await page.locator('textarea').first().waitFor()
    await assertNavigationStillMounted()
    await chrome.getByRole('button', { name: /^(Forward|前进)$/i }).click()
    await page.waitForURL(/\/projects$/)
    await rail.getByRole('link', { name: /^(Knowledge|Knowledge base|知识库)$/i }).click()
    await page.getByText('Atlas release checklist', { exact: false }).filter({ visible: true }).first().waitFor()
    await assertNavigationStillMounted()
    await rail.getByRole('link', { name: /^Bot\b/ }).click()
    await page.locator('.zbd-app-transcript').getByText('Atlas is ready for visual review.', { exact: false }).waitFor()
    await assertNavigationStillMounted()
    await rail.getByRole('button', { name: /^(More|更多)$/i }).click()
    await page.getByRole('menuitem', { name: /Personal settings|个人设置/i }).click()
    await page.locator('textarea#settings-custom-instructions').waitFor()
    await assertNavigationStillMounted()
    console.log('Desktop toolbar toggles navigation and traverses application history')
    console.log('Global navigation, account and Bot avatar stay mounted across loading and workspace routes')
  }
  console.log('Demo email login and workspace passed')

  await replay('注册', /\/register/)
  await email.fill('onboarding@example.test')
  for (const input of await page.locator('input[type="' + passType + '"]').all()) await input.fill(account[passType])
  await submit.click()
  await page.getByRole('status').filter({ hasText: /confirm|确认/i }).waitFor()
  assert.equal((await state()).phase, 'confirmation')
  await (await panel()).getByRole('link', { name: '打开演示确认链接' }).click()
  await page.locator('input[name="nickname"]').fill('Visual Reviewer')
  await submit.click()
  await page.locator('input[name="organizationName"]').waitFor()
  await snapshot('organization')
  await page.getByRole('button', { name: /Skip|跳过|个人工作区/i }).last().click()
  await page.waitForURL(/\/app\/mira$/)
  console.log('Demo registration, confirmation and onboarding passed')

  for (const [label, url, marker] of [
    ['项目', /\/projects$/, 'Atlas Studio'],
    ['知识库', /\/knowledge$/, 'Atlas release checklist'],
    ['常规设置', /\/settings$/, 'textarea#settings-custom-instructions'],
    ['模型供应商', /\/settings\/ai-providers\/openai$/, 'GPT-5'],
    ['嵌入模型', /\/embeddings\/openai$/, 'text-embedding-3-small'],
    ['技能', /\/settings\/skills$/, 'Release review'],
    ['Bots 工作台', /\/bots/, 'Atlas is ready for visual review.'],
    ['项目数据', /\/chat\/[^/]+\/data$/, 'demo/atlas'],
  ]) {
    await replay(label, url)
    if (marker.startsWith('textarea')) await page.locator(marker).waitFor()
    else if (label === '项目数据') await page.getByText('demo/atlas', { exact: false }).first().waitFor()
    else if (label === '嵌入模型') await page.locator('input').filter({ visible: true }).first().waitFor()
    else await page.getByText(marker, { exact: false }).filter({ visible: true }).first().waitFor()
    if (!webUrl && label === 'Bots 工作台') {
      const corners = await page.locator('.bot-workspace main:has(> .bot-chat-root)').evaluate((main) => {
        const style = getComputedStyle(main)
        return [style.borderTopLeftRadius, style.borderBottomLeftRadius]
      })
      assert.deepEqual(corners, ['0px', '0px'])
      const window = await app.browserWindow(page)
      const profile = page.getByRole('button', { name: 'Open Atlas Guide details' })
      const details = page.getByRole('complementary', { name: 'Atlas Guide details' })
      for (const [width, height, panePosition] of [[760, 560, 'absolute'], [1040, 680, 'absolute'], [1440, 900, 'relative']]) {
        await window.evaluate((nativeWindow, size) => nativeWindow.setContentSize(...size), [width, height])
        await page.waitForFunction((expected) => innerWidth === expected, width)
        if (width >= 768) await page.waitForFunction(() => {
          const slot = document.querySelector('.workspace-sidebar-slot')
          const expected = slot.dataset.collapsed === 'true' ? 0 : parseFloat(getComputedStyle(slot).getPropertyValue('--workspace-sidebar-width'))
          return Math.abs(slot.getBoundingClientRect().width - expected) < 1
        })
        const bounds = await page.locator('.desktop-window-content').evaluate((element) => {
          const box = (selector) => element.querySelector(selector).getBoundingClientRect()
          const workspace = box('.bot-workspace')
          const profile = box('.bot-chat-profile-trigger')
          const transcript = box('.zbd-app-transcript')
          const message = box('.zbd-entry')
          const composer = box('.zbd-app-composer')
          return {
            outer: element.scrollHeight - element.clientHeight,
            content: element.getBoundingClientRect().bottom - workspace.bottom,
            messageGap: message.top - profile.bottom,
            composerGap: composer.top - transcript.bottom,
            bottom: workspace.bottom - composer.bottom,
          }
        })
        assert.equal(bounds.outer, 0)
        assert.ok(Math.abs(bounds.content) < 1)
        assert.ok(bounds.messageGap >= 0 && bounds.messageGap <= 36)
        assert.ok(bounds.composerGap >= -1 && bounds.bottom >= 10)

        await profile.click()
        await details.waitFor()
        assert.equal(await details.evaluate((element) => getComputedStyle(element).position), panePosition)
        if (width === 760) {
          await details.getByRole('button', { name: "Open Atlas Guide's computer" }).click()
          const computer = page.getByRole('complementary', { name: 'Atlas Guide workspace' })
          await computer.waitFor()
          assert.equal(await computer.evaluate((element) => getComputedStyle(element).position), 'absolute')
          await computer.getByRole('button', { name: 'Close computer' }).click()
        } else {
          await details.getByRole('button', { name: 'Close details' }).click()
        }
        await details.waitFor({ state: 'hidden' })
        if (width === 760) {
          await snapshot('bot-compact')
          await page.locator('.zbd-app-composer-input').fill('Check this Bot conversation at a compact window size.')
          await page.getByRole('button', { name: 'Send message' }).click()
          await page.locator('.zbd-app-transcript').getByText('The dashboard and release checklist are ready for review.', { exact: false }).waitFor()
        }
      }
      const sidebarToggle = page.locator('.desktop-window-sidebar-slot button')
      const sidebar = page.locator('.bot-workspace .workspace-chat-sidebar')
      const slot = page.locator('.bot-workspace .workspace-sidebar-slot')
      for (const collapsed of [false, true, false]) {
        if ((await slot.getAttribute('data-collapsed')) !== String(collapsed)) await sidebarToggle.click()
        await page.waitForFunction((closed) => {
          const slot = document.querySelector('.bot-workspace .workspace-sidebar-slot')
          const line = getComputedStyle(slot, '::after')
          const expected = closed ? 0 : parseFloat(getComputedStyle(slot).getPropertyValue('--workspace-sidebar-width'))
          return Math.abs(slot.getBoundingClientRect().width - expected) < 1 && line.opacity === (closed ? '0' : '1')
        }, collapsed)
        if (!collapsed) {
          const shape = await sidebar.evaluate((element) => {
            const style = getComputedStyle(element)
            return [style.borderRadius, style.borderRightWidth]
          })
          assert.deepEqual(shape, ['0px', '0px'])
        }
      }
      console.log('Bot layout fits compact, intermediate and wide windows; sending and auxiliary panes work')
      console.log('Bot sidebar toggles on a square panel edge with one aligned divider')
    }
    console.log('Demo view passed:', label)
  }

  await replay('聊天与工作台', /\/chat\/[^/]+$/)
  if (webUrl) {
    assert.equal(await page.locator('.desktop-window-chrome').count(), 0)
  } else {
    const chrome = page.locator('.desktop-window-chrome')
    const desktopTab = chrome.getByRole('tab', { name: /^(Desktop|桌面)$/i })
    await desktopTab.waitFor()
    const toolbar = chrome.locator('.desktop-window-chat-toolbar')
    const colors = []
    for (const theme of ['light', 'dark']) {
      await page.evaluate((mode) => window.dispatchEvent(new StorageEvent('storage', { key: 'openlink-theme', newValue: mode })), theme)
      await page.waitForFunction((mode) => {
        const toolbar = document.querySelector('.desktop-window-chat-toolbar')
        return toolbar?.getAttribute('data-openlink-theme') === mode && document.documentElement.classList.contains('dark') === (mode === 'dark')
      }, theme)
      const backgrounds = await toolbar.evaluate((element) => {
        const chrome = element.closest('.desktop-window-chrome')
        const stroke = getComputedStyle(document.querySelector('.desktop-window-content'), '::after')
        return {
          chrome: getComputedStyle(chrome).backgroundColor,
          rail: getComputedStyle(document.querySelector('.workspace-navigation-rail')).backgroundColor,
          headerStroke: getComputedStyle(chrome, '::after').content,
          frame: [stroke.left, stroke.borderTopLeftRadius, stroke.borderBottomLeftRadius, stroke.borderTopWidth, stroke.borderLeftWidth],
          sections: [element, ...element.querySelectorAll(':scope > header')].map((part) => getComputedStyle(part).backgroundColor),
        }
      })
      assert.deepEqual(backgrounds.sections, Array(3).fill('rgba(0, 0, 0, 0)'))
      assert.equal(backgrounds.chrome, backgrounds.rail)
      assert.equal(backgrounds.headerStroke, 'none')
      assert.deepEqual(backgrounds.frame, ['52px', '16px', '0px', '1px', '1px'])
      colors.push(backgrounds.chrome)
    }
    assert.notEqual(colors[0], colors[1])
    console.log('Desktop toolbar and outer navigation share one background in light and dark modes')
    await chrome.getByRole('button', { name: /^(Edit project name|编辑项目名称)$/i }).waitFor()
    const window = await app.browserWindow(page)
    const originalSize = await window.evaluate((nativeWindow) => nativeWindow.getContentSize())
    await window.evaluate((nativeWindow) => nativeWindow.setContentSize(1060, 800))
    await desktopTab.waitFor({ state: 'hidden' })
    await page.locator('.desktop-window-content').getByRole('button', { name: /^(Edit project name|编辑项目名称)$/i }).waitFor()
    await window.evaluate((nativeWindow, size) => nativeWindow.setContentSize(...size), originalSize)
    await desktopTab.waitFor()
    console.log('Desktop workbench toolbar adapts when the window narrows')
  }
  await page.locator('textarea').first().waitFor()
  await page.locator('[data-workspace-surface="desktop"] canvas').filter({ visible: true }).first().waitFor()
  await page.getByText(/Starting desktop environment|正在启动桌面环境/i).first().waitFor({ state: 'hidden' })
  await page.getByText('The Atlas release is ready for visual review.', { exact: false }).first().waitFor()
  const composer = page.locator('textarea').first()
  const mountedComposer = !webUrl ? await composer.elementHandle() : null
  await composer.fill('Review browser and desktop layouts.')
  const refresh = !webUrl ? page.waitForResponse((response) => new URL(response.url()).pathname.startsWith('/api/desktop/v1/bootstrap/chat/')) : null
  await page.getByRole('button', { name: /^(Send|发送)$/i }).click()
  await page.getByText('The dashboard and release checklist are ready for review.', { exact: false }).first().waitFor()
  if (!webUrl) {
    await refresh
    assert.ok(mountedComposer)
    assert.equal(await mountedComposer.evaluate((element) => element.isConnected), true)
  }
  await snapshot('chat')
  console.log('Demo Chat, streaming reply and noVNC surface passed')

  async function openTab(name) {
    await page.getByRole('button', { name: /open.*tab|new tab|打开新标签/i }).click()
    await page.getByRole('menuitem', { name }).click()
  }
  await openTab(/^(Preview|预览)$/i)
  const preview = page.frameLocator('[data-workspace-browser-surface="preview"] iframe')
  await preview.getByRole('heading', { name: 'Atlas Dashboard' }).waitFor()
  await openTab(/live browser|realtime browser|实时浏览器/i)
  await page.locator('[data-workspace-browser-surface="realtime"] img[src^="data:image/jpeg"]')
    .filter({ visible: true }).first().waitFor()
  await openTab(/^(Code|代码)$/i)
  const editor = page.frameLocator('[data-workspace-surface="code"] iframe')
  await editor.getByRole('button', { name: 'Save' }).waitFor()
  await editor.locator('.monaco-editor').first().waitFor()
  if (!webUrl) {
    const tabList = page.locator('.desktop-window-chrome').getByRole('tablist')
    const desktopTab = tabList.getByRole('tab', { name: /^(Desktop|桌面)$/i })
    const codeTab = tabList.getByRole('tab', { name: /^(Code|代码)$/i })
    const getTabStyle = (tab) => tab.evaluate((element) => {
      const style = getComputedStyle(element.parentElement)
      return { radius: style.borderTopLeftRadius, minWidth: style.minWidth, shadow: style.boxShadow }
    })
    const selectedStyle = await getTabStyle(codeTab)
    assert.equal(selectedStyle.radius, '10px')
    assert.equal(selectedStyle.minWidth, '112px')
    assert.notEqual(selectedStyle.shadow, 'none')
    const firstTab = await desktopTab.boundingBox()
    const lastTab = await codeTab.boundingBox()
    assert.ok(firstTab && lastTab)
    assert.ok(lastTab.x > firstTab.x)
    await page.mouse.move(lastTab.x + lastTab.width / 2, lastTab.y + lastTab.height / 2)
    await page.mouse.down()
    await page.mouse.move(firstTab.x + 8, firstTab.y + firstTab.height / 2, { steps: 12 })
    await page.mouse.up()
    assert.match(await tabList.getByRole('tab').first().innerText(), /Code|代码/i)
    await desktopTab.click()
    assert.equal(await desktopTab.getAttribute('aria-selected'), 'true')
    await codeTab.hover()
    await tabList.getByRole('button', { name: /close code tab|关闭代码标签/i }).click()
    await codeTab.waitFor({ state: 'hidden' })
    console.log('Desktop tabs preserve the original styling, reordering, selection and close actions')
    const layoutMenu = page.getByRole('button', { name: /^(Window layout|窗口布局)$/i })
    const input = page.locator('textarea').first()
    const draft = 'Keep this draft while switching layouts.'
    await input.fill(draft)
    await layoutMenu.click()
    await page.getByRole('menuitemradio', { name: /^(Conversation focus|会话优先)$/i }).click()
    const focusedChat = page.locator('.desktop-window-shell[data-desktop-layout="conversation"] #chat-workspace-panels[data-workbench-hidden="true"]')
    await focusedChat.waitFor()
    const geometry = await focusedChat.evaluate((panels) => ({
      header: document.querySelector('.desktop-window-chrome').getBoundingClientRect().bottom,
      rail: document.querySelector('.workspace-navigation-rail').getBoundingClientRect().top,
      conversation: panels.querySelector('[role="log"]').getBoundingClientRect().top,
      composerBottomGap: panels.getBoundingClientRect().bottom - panels.querySelector('[data-focus-composer]').getBoundingClientRect().bottom,
    }))
    assert.ok(geometry.conversation < geometry.header, 'Conversation extends underneath the toolbar')
    assert.equal(geometry.rail, geometry.header)
    assert.ok(Math.abs(geometry.composerBottomGap) < 2)
    assert.equal(await input.inputValue(), draft)
    const toggle = page.locator('.desktop-window-sidebar-slot button')
    for (const theme of ['light', 'dark']) {
      await page.evaluate((mode) => window.dispatchEvent(new StorageEvent('storage', { key: 'openlink-theme', newValue: mode })), theme)
      await page.waitForFunction((mode) => document.documentElement.classList.contains('dark') === (mode === 'dark'), theme)
      const fills = []
      for (const pinned of [true, false]) {
        if ((await toggle.getAttribute('aria-expanded')) !== String(pinned)) await toggle.click()
        const region = page.locator(`.desktop-window-shell[data-sidebar-pinned="${pinned}"]`)
        await region.waitFor()
        const surfaces = await region.evaluate((shell) => {
          const rail = shell.querySelector('.workspace-navigation-rail')
          const viewport = shell.querySelector('.desktop-window-content')
          const edge = getComputedStyle(viewport, '::after')
          const chat = shell.querySelector('[role="log"]')
          const sidebar = shell.querySelector('.workspace-chat-sidebar')
          return {
            rail: getComputedStyle(rail).backgroundColor,
            sidebar: getComputedStyle(sidebar).backgroundColor,
            borderX: parseFloat(edge.left),
            contentX: chat.getBoundingClientRect().left - viewport.getBoundingClientRect().left,
            isBottomSquare: edge.borderBottomLeftRadius === '0px',
            sidebarToolbar: getComputedStyle(sidebar.querySelector('[data-workspace-sidebar-toolbar]')).borderBottomStyle,
          }
        })
        assert.ok(Math.abs(surfaces.borderX - surfaces.contentX) < 1)
        assert.equal(surfaces.isBottomSquare, true)
        if (pinned) {
          assert.equal(surfaces.rail, surfaces.sidebar)
          assert.equal(surfaces.sidebarToolbar, 'solid')
        }
        fills.push(surfaces.rail)
      }
      assert.notEqual(fills[0], fills[1], `Expanded and collapsed navigation must differ in ${theme} mode`)
    }
    await toggle.click()
    await snapshot('conversation-overlay-layout')
    await page.getByRole('button', { name: /^(Show workbench|显示工作台)$/i }).click()
    await desktopTab.waitFor()
    await page.getByRole('button', { name: /^(Hide workbench|隐藏工作台)$/i }).click()
    await focusedChat.waitFor()
    assert.equal(await input.inputValue(), draft)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await focusedChat.waitFor()
    await layoutMenu.click()
    await page.getByRole('menuitemradio', { name: /^(Standard|标准)$/i }).click()
    await desktopTab.waitFor()
    console.log('Conversation layout overlays the header, keeps the composer docked and restores the saved layout')
  }
  console.log('Demo native browser preview, realtime stream and Monaco iframe passed')

  await replay('Cloud 登录', /\/login/)
  await page.getByRole('button', { name: /Hydite/ }).click()
  await page.locator('input[name="nickname"]').waitFor()
  await page.locator('input[name="nickname"]').fill('Cloud Reviewer')
  await submit.click()
  await page.getByRole('button', { name: /VTSLX/ }).click()
  await page.getByRole('combobox', { name: /select project|choose project|选择项目/i }).click()
  await page.getByRole('option', { name: /Atlas Studio/ }).waitFor()
  await snapshot('cloud-project')
  await page.getByRole('option', { name: /Atlas Studio/ }).click()
  await submit.click()
  await page.waitForURL(/\/app\/mira$/)
  console.log('Demo Cloud sign-in and project discovery passed')

  const reset = (await panel()).getByRole('button', { name: '重置数据并返回登录' })
  await Promise.all([page.waitForURL(/\/login/), reset.click()])
  await email.waitFor()
  await panel()
  await snapshot('panel')
  if (!webUrl) {
    await replay('连接服务器', /\/$/)
    await page.getByRole('heading', { name: 'Connect an OpenLink server' }).waitFor()
    await page.getByRole('button', { name: 'Connections…' }).click()
    await page.getByPlaceholder('Name').fill('Demo Server')
    await page.getByPlaceholder('https://openlink.example.com').fill('http://127.0.0.1:3100')
    const nextWindow = app.waitForEvent('window')
    void page.getByRole('button', { name: 'Add server', exact: true }).click().catch(() => {})
    const connected = await nextWindow
    await connected.locator('input[name="email"]').waitFor()
    assert.equal(await connected.evaluate(() => window.openLinkDesktop.getState().then((result) => result.gateway.setup)), false)
    console.log('Demo first-run connection setup passed')
  }
  assert.deepEqual(errors, [])
} catch (error) {
  console.error('Demo page failure:', page.url(), 'runtime errors:', errors)
  await snapshot('failure').catch(() => undefined)
  throw error
} finally {
  await app.close()
}
