import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, writeFile, mkdir, rm, realpath, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { defaults } from '../src/shared.ts'
import { initial } from '../src/header.ts'
import { GUEST_SCROLLBAR_CSS, GUEST_SCROLLBAR_SCRIPT } from '@openchamber/sdk'
import { GUEST_UI_LOOK_CSS } from '@openchamber/sdk/ui'

const root = resolve('dist/openchamber-kanban')
const dir = await mkdtemp(join(await realpath(tmpdir()), 'kanban-browser-'))
const projects = ['Northwind', 'Field notes', 'Research', 'Launch', 'Studio', 'Sandbox', 'Checkout'].map(
  (name, i) => ({ id: `test${i}`, directory: join(dir, name), name }),
)
const [primary, notes, empty, , , , checkout] = projects
const file = join(primary.directory, 'Delivery.md')
const archive = 'Delivery_done.md'
const token = randomUUID()
const server = createServer(async (req, res) => {
  if (req.url === '/')
    return res.end(`<style>body{margin:0}iframe{border:0;width:100%;height:100%}</style>
  <script>
  let guest
  function ready(payload){guest.postMessage({...window.env,type:'ready',payload},'*')}
  window.onmessage=async({source,data:m})=>{
    guest=source;window.env={channel:m.channel,v:m.v}
    if(m.type==='hello')return ready(await handle(m))
    const payload=await handle(m)
    if(payload?.testFailure)return guest.postMessage({...window.env,type:'result',id:m.id,ok:false,error:payload.testFailure},'*')
    if(m.id)guest.postMessage({...window.env,type:'result',id:m.id,ok:true,payload},'*')
  }
  </script><iframe sandbox="allow-scripts" src="/index.html"></iframe>`)
  const type = { '/index.html': 'text/html', '/style.css': 'text/css', '/page.js': 'text/javascript' }[
    req.url
  ]
  if (!type) return res.writeHead(404).end()
  res.setHeader('Content-Type', type + '; charset=utf-8')
  const content = await readFile(join(root, req.url))
  // Match the released web host's appended guest style order (html-styles.js).
  res.end(
    req.url === '/index.html'
      ? `${content}<style>${GUEST_SCROLLBAR_CSS}${GUEST_UI_LOOK_CSS}</style><script>${GUEST_SCROLLBAR_SCRIPT}</script>`
      : content,
  )
})
const listen = async (s) => {
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  return `http://127.0.0.1:${s.address().port}`
}
const hostURL = await listen(server)
const probe = createServer(),
  url = await listen(probe)
probe.close()
const service = spawn(process.execPath, ['service.js'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    OPENCHAMBER_SERVICE_TOKEN: token,
    OPENCHAMBER_SERVICE_DATA_DIR: dir,
    OPENCHAMBER_SERVICE_PORT: new URL(url).port,
  },
})
let browser
try {
  await mkdir('docs/evidence', { recursive: true })
  for (const p of projects) await mkdir(p.directory)
  const config = JSON.stringify({
    projects: projects.slice(0, -1).map(({ id, directory }) => ({ id, directory })),
  })
  const sample = initial('Northwind', defaults)
    .replace(
      '## Inbox',
      '## Inbox\n\n- [ ] Interview **design partners** #research ^intro\n  - [x] Confirm the panel\n  - [ ] Send discussion guide\n- [ ] Revisit [[Pricing|pricing tiers]] @{2027-01-15} ^tiers\n- [ ] Mobile navigation #design ^nav',
    )
    .replace(
      '## Ready',
      '## Ready\n\n- [ ] Document `sync()` behavior ^sync\n- [ ] Prepare field notes ^notes\n  Include travel and equipment.',
    )
    .replace(
      '## Working',
      '## Working\n\n- [ ] Prototype the weekly digest #email ^digest\n- [ ] Review contrast in dark mode ^light',
    )
    .replace('## Verification', '## Verification\n\n- [ ] Test exports on Windows ^test')
    .replace('## Done', '## Done | >\n\n- [x] Confirm kickoff ^start')
  await writeFile(file, sample)
  await writeFile(join(primary.directory, archive), sample.replace('Interview', 'Archived'))
  await writeFile(
    join(notes.directory, 'Sketches.md'),
    '---\nkanban-plugin: list\n---\n## Ideas\n\n- A plain card\n- A plain card\n\n%% kanban:settings\n## Ignore this\n- Hidden\n%%\n',
  )
  await writeFile(join(checkout.directory, 'Decoy.md'), sample)
  await writeFile(
    join(projects[5].directory, 'Backlog_done.md'),
    '---\nview: board\n---\n## Completed\n\n- [x] Team review\n  - [x] Signed off\n',
  )
  const launchFile = join(projects[3].directory, 'Backlog.md')
  const releaseTask =
    '- [ ] Verify release notes ^review\n  - [x] Check links\n    - [ ] Confirm destinations'
  const launchBase = initial('Launch', defaults)
    .replace('## Inbox', '## Inbox\n\n- [ ] Ask for feedback [history](#^old) ^survey')
    .replace('## Ready', '## Ready\n\n- [ ] Schedule preview ^preview')
    .replace('## Working', '## Working\n\n- [ ] Prepare changelog ^changes')
  const tail = '\n***\n\n## Archive\n\n- [x] Old card ^old\n  - [x] Nested history\n'
  const launch =
    launchBase
      .replace('## Verification', '## Verification\n\n' + releaseTask)
      .replace('## Done', '## Done | >') + tail
  await writeFile(launchFile, launch)
  const keyboardFile = join(projects[4].directory, 'Backlog.md')
  const unreferenced = '---\nview: board\n---\n## Queue\n\n- [ ] First\n- [ ] Second\n- [ ] Third\n'
  await writeFile(keyboardFile, unreferenced)
  for (let n = 0; n < 50; n++) {
    if (await fetch(url + '/health').catch(() => null)) break
    await wait(100)
  }
  assert.equal((await fetch(url + '/health')).status, 403)
  const auth = { authorization: `Bearer ${token}` }
  assert.equal((await fetch(url + '/health', { headers: auth })).status, 200)
  assert.equal((await fetch(url + '/authorize', { method: 'POST', headers: auth })).status, 400)
  const opened = [],
    copied = []
  const prefs = {},
    issues = [],
    events = []
  let delay = false
  let storageGate, createGate
  function ready(dark = false) {
    const fg = dark ? '#e2e6ec' : '#212936',
      bg = dark ? '#17191e' : '#fafbfc',
      muted = dark ? '#a6b1c2' : '#636f81',
      accent = dark ? '#a4bafb' : '#305bc3'
    return {
      locale: 'en',
      directory: checkout.directory,
      session: null,
      surface: 'page',
      connection: { connected: false, account: '' },
      settings: {},
      item: null,
      features: { pageDirtyGuard: true },
      theme: {
        mode: dark ? 'dark' : 'light',
        tokens: {
          background: bg,
          foreground: fg,
          elevated: dark ? '#2a303a' : '#fff',
          muted,
          subtle: muted,
          border: dark ? '#414756' : '#dce0e6',
          hover: dark ? '#373f4f' : '#edf1f8',
          selection: dark ? '#2a3d5e' : '#e4edff',
          focus: accent,
          primary: '#305bc3',
          mutedSurface: dark ? '#21252d' : '#eef1f5',
          elevatedForeground: fg,
          active: fg,
          selectionForeground: accent,
          primaryForeground: '#fff',
          primaryText: accent,
          successText: accent,
          warningText: dark ? '#ffcc70' : '#875608',
          errorText: dark ? '#ff9d95' : '#af2c25',
          infoText: accent,
          success: accent,
          warning: accent,
          error: accent,
          info: accent,
          font: 'system-ui',
          fontSize: '14px',
          mono: 'monospace',
          radius: '7px',
        },
      },
    }
  }
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chrome',
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: ['--disable-features=OverlayScrollbar'],
  })
  const page = await browser.newPage({ viewport: { width: 1360, height: 720 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => issues.push(e.message))
  await page.exposeFunction('handle', async ({ type, payload: p }) => {
    if (type === 'hello') return ready()
    if (type === 'open-url') {
      opened.push(p.url)
      return
    }
    if (type === 'clipboard-write') {
      copied.push(p.text)
      return
    }
    if (type === 'page-dirty') {
      events.push(p.dirty)
      return
    }
    if (type === 'workspace-read')
      return p.kind === 'projects'
        ? { kind: 'projects', state: 'ready', projects }
        : {
            ...p,
            state: 'ready',
            worktrees:
              p.projectId === primary.id
                ? [{ directory: checkout.directory, name: 'Copy', branch: 'test', status: 'ready' }]
                : [],
          }
    if (type === 'storage') {
      assert.ok(!p.scope)
      if (storageGate && p.op === 'set' && p.key === 'columns') {
        await storageGate.promise
        storageGate = null
        return { testFailure: 'Defaults write failed' }
      }
      if (p.op === 'set') prefs[p.key] = p.value
      return { storage: true, op: p.op, found: p.key in prefs, value: prefs[p.key] }
    }
    if (type === 'service-request') {
      if (createGate && p.path === '/create') {
        await createGate.promise
        createGate = null
      }
      const response = await fetch(url + p.path, { method: p.method, headers: auth, body: p.body })
      const body = await response.text()
      if (delay && p.path === '/read' && p.body.includes('Sketches')) await wait(600)
      return { status: response.status, body }
    }
  })
  await page.goto(hostURL)
  const ui = page.frameLocator('iframe')
  const btn = (name) => ui.getByRole('button', { name, exact: true })
  const item = (name) => ui.getByRole('menuitem', { name, exact: true })
  const popup = ui.getByRole('menu')
  const option = async (name) => {
    await btn('Board options').click()
    await item(name).click()
  }
  const snap = async (name) => {
    await ui
      .locator('body')
      .evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      )
    await page.screenshot({ path: `docs/evidence/${name}.png` })
  }
  const picker = ui.getByLabel('Board', { exact: true })
  const editor = ui.getByLabel('Draft', { exact: true })
  const focused = (loc) => loc.evaluate((e) => e === e.ownerDocument.activeElement)
  async function inBounds() {
    await popup.waitFor()
    const box = await popup.boundingBox()
    const { width, height } = page.viewportSize()
    assert.ok(
      box.width > 120 &&
        box.height > 50 &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= width &&
        box.y + box.height <= height,
      JSON.stringify(box),
    )
    return box
  }
  const frozen = async () => {
    await ui.locator('dialog fieldset:disabled').waitFor()
    assert.equal(await ui.locator('dialog :is(input,button,select):enabled').count(), 0)
    await page.keyboard.press('Escape')
    assert.equal(await ui.locator('dialog[open]').count(), 1)
  }
  await btn('Project access').click()
  const example = JSON.parse(await ui.getByLabel('Example roots.json').inputValue())
  assert.deepEqual(example, JSON.parse(config))
  await btn('Close').click()
  await writeFile(join(dir, 'roots.json'), config)
  await option('Refresh')
  await ui.getByText('design partners').waitFor()
  assert.equal(await picker.inputValue(), 'Delivery.md')
  assert.equal(await btn('Checkout').count(), 0)
  const geometry = () =>
    ui.locator('.lane,article').evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect()
        return [x, y, width, height, getComputedStyle(node).scrollbarWidth]
      }),
    )
  await page.setViewportSize({ width: 1100, height: 360 })
  await page.mouse.move(5, 5)
  const rest = await geometry()
  await page.mouse.move(90, 155)
  const hover = await geometry()
  console.log(
    'Hover geometry [x,y,width,height,scrollbarWidth] first lane + first two cards:',
    rest.slice(0, 3),
    hover.slice(0, 3),
  )
  assert.deepEqual(hover, rest)
  await page.mouse.move(5, 5)
  assert.deepEqual(await geometry(), rest)
  for (const control of [
    btn('Board options'),
    btn('Column actions Inbox'),
    ui.locator('article').first().getByLabel('Card actions'),
    btn('Column actions Ready'),
    ui.locator('[id="^sync"]').getByLabel('Card actions'),
  ]) {
    await control.hover()
    assert.deepEqual(await geometry(), rest)
    await control.click()
    await inBounds()
    assert.deepEqual(await geometry(), rest)
    await page.keyboard.press('Escape')
    await popup.waitFor({ state: 'detached' })
    assert.ok(await focused(control))
    assert.deepEqual(await geometry(), rest)
  }
  console.log('PASS stable card/lane rectangles and scrollbar width across hover and all three overlays')
  await ui.locator('article').first().getByLabel('Card actions').click()
  await inBounds()
  await ui
    .locator('.lane')
    .first()
    .evaluate((lane) => {
      lane.scrollTop = 80
    })
  await popup.waitFor({ state: 'detached' })
  await ui
    .locator('.lane')
    .first()
    .evaluate((lane) => {
      lane.scrollTop = 0
    })
  await page.setViewportSize({ width: 1360, height: 720 })
  await page.mouse.move(5, 5)
  await ui
    .locator('article')
    .first()
    .evaluate((e) => e.blur())
  await snap('wide-light')
  const boardMenu = btn('Board options')
  await boardMenu.press('ArrowDown')
  await inBounds()
  assert.ok(await focused(item('Create board…')))
  await page.keyboard.press('End')
  assert.ok(await focused(item('Project access…')))
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  assert.ok(await focused(item('Refresh')))
  await snap('board-menu')
  await page.mouse.click(8, 8)
  await popup.waitFor({ state: 'detached' })
  const cardMenu = ui.locator('article').first().getByLabel('Card actions')
  await cardMenu.press('Enter')
  await item('Edit').waitFor()
  await page.keyboard.press('ArrowDown')
  await snap('card-menu')
  await page.keyboard.press('ArrowRight')
  await item('Inbox · bottom').waitFor()
  await page.keyboard.press('ArrowLeft')
  await item('Move to…').waitFor()
  assert.ok(await focused(item('Move to…')))
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'detached' })
  assert.ok(await focused(cardMenu))
  await page.evaluate((r) => window.ready(r), ready(true))
  await ui.locator('html[data-oc-theme=dark]').waitFor()
  await snap('wide-dark')
  await btn('Column actions Ready').click()
  await inBounds()
  assert.equal(await item('Remove empty column…').isDisabled(), true)
  await snap('lane-menu-dark')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 374, height: 680 })
  await snap('narrow-dark')
  await cardMenu.click()
  await inBounds()
  await item('Move to…').click()
  await item('Done · complete').waitFor()
  await inBounds()
  await snap('move-menu-narrow')
  await ui.locator('.lanes').evaluate((e) => {
    e.scrollLeft = e.scrollWidth
  })
  await popup.waitFor({ state: 'detached' })
  await ui.locator('.lanes').evaluate((e) => {
    e.scrollLeft = 0
  })
  await page.evaluate((r) => window.ready(r), ready())
  await ui.locator('html[data-oc-theme=light]').waitFor()
  await snap('narrow-light')
  assert.equal(await ui.locator('main').evaluate((e) => e.scrollWidth === e.clientWidth), true)
  await page.setViewportSize({ width: 1360, height: 720 })
  await btn('Field notes').click()
  await ui.getByText('A plain card').first().waitFor()
  const single = ui.locator('strong#current-board')
  assert.equal(await single.innerText(), 'Sketches.md')
  assert.equal(await ui.getByRole('heading', { name: 'Board: Sketches.md' }).count(), 1)
  assert.equal(await picker.count(), 0)
  await option('Refresh')
  await ui.getByText('Up to date', { exact: true }).waitFor()
  assert.equal(await single.innerText(), 'Sketches.md')
  assert.equal(await picker.count(), 0)
  assert.equal(await ui.locator('article').count(), 2)
  assert.equal(await ui.getByText('Hidden').count(), 0)
  await btn('Sandbox').click()
  await ui.getByText(/Companion archive/).waitFor()
  assert.equal(await single.innerText(), 'Backlog_done.md · Archive')
  assert.equal(await picker.count(), 0)
  assert.equal(await ui.locator('article input:enabled').count(), 0)
  await btn('Launch').click()
  await btn('Archive (1)').waitFor()
  assert.equal(await ui.getByText('Old card').count(), 0)
  await btn('Archive (1)').click()
  await ui.getByText('Old card').waitFor()
  assert.equal(await ui.locator('#archive input:checked:disabled').count(), 2)
  assert.equal(await btn('Card actions').count(), 0)
  await option('Refresh')
  await ui.getByText('Up to date', { exact: true }).waitFor()
  assert.equal(await btn('Archive (1)').getAttribute('aria-pressed'), 'true')
  await btn('Active').click()
  await ui.getByRole('link', { name: 'history' }).click()
  await ui.locator('#archive [id="^old"]:focus').waitFor()
  await btn('Active').click()
  assert.equal(await readFile(launchFile, 'utf8'), launch)
  const review = ui.locator('[id="^review"]')
  const complete = review.getByLabel('Complete and move to Done')
  await complete.click()
  await ui.getByText(/Finish all subtasks/).waitFor()
  assert.ok(!(await complete.isChecked()))
  assert.ok(await focused(complete))
  assert.equal(await readFile(launchFile, 'utf8'), launch)
  await snap('checkbox-blocked')
  await review.getByLabel(/Confirm destinations/).click()
  await review.locator('input:checked').nth(1).waitFor()
  assert.ok(!(await complete.isChecked()))
  assert.equal(await readFile(launchFile, 'utf8'), launch.replace('[ ] Confirm', '[x] Confirm'))
  await complete.press('Space')
  await ui.locator('.lane.closed:focus').waitFor()
  assert.equal(await ui.locator('.lane.closed .count').innerText(), '1')
  const checkedTask = releaseTask.replaceAll('[ ]', '[x]')
  const completed = launchBase.replace('## Done', '## Done | >\n\n' + checkedTask) + tail
  assert.equal(await readFile(launchFile, 'utf8'), completed)
  await option('Refresh')
  await ui.getByText('Up to date', { exact: true }).waitFor()
  await btn('Expand Done').click()
  const reopen = review.getByLabel('Reopen in Verification')
  await reopen.waitFor()
  assert.ok(await reopen.isChecked())
  await page.setViewportSize({ width: 1600, height: 600 })
  await snap('single-board-complete')
  await reopen.click()
  await complete.waitFor()
  assert.ok(await focused(review))
  assert.ok(!(await complete.isChecked()))
  assert.equal(
    await readFile(launchFile, 'utf8'),
    launch.replace('[ ] Confirm', '[x] Confirm').replace('Done | >', 'Done'),
  )
  await complete.click()
  await reopen.waitFor()
  assert.equal(await readFile(launchFile, 'utf8'), completed.replace('Done | >', 'Done'))
  await reopen.press('Space')
  await complete.waitFor()
  assert.ok(await focused(review))
  await complete.click()
  await review.getByLabel('Reopen in Verification').waitFor()
  await review.getByLabel('Card actions').click()
  await item('Archive…').click()
  await btn('Archive').click()
  await btn('Archive (2)').click()
  const history = ui.locator('#archive article')
  assert.equal(await history.first().getAttribute('id'), '^review')
  assert.equal(await history.first().locator('input:disabled:checked').count(), 3)
  await snap('archive')
  await history.first().getByText('Restore to Done').click()
  await reopen.waitFor()
  assert.ok(await focused(review))
  assert.equal(await btn('Active').getAttribute('aria-pressed'), 'true')
  assert.equal(await btn('Archive (1)').count(), 1)
  assert.equal(await readFile(launchFile, 'utf8'), completed.replace('Done | >', 'Done'))
  console.log('PASS archive toggle, refresh, read-only tasks, newest first and lossless restore')
  await page.setViewportSize({ width: 1360, height: 720 })
  console.log(
    'PASS nested refusal, focus, keyboard and pointer completion, collapsed Done reload and Verification reopen with exact bytes',
  )
  await btn('Studio').click()
  const first = ui.locator('article').filter({ hasText: 'First' })
  await first.press('Alt+ArrowDown')
  await ui
    .locator('article:focus')
    .filter({ hasText: 'First' })
    .and(ui.locator('article:nth-child(2)'))
    .waitFor()
  const reordered = unreferenced.replace('- [ ] First\n- [ ] Second', '- [ ] Second\n- [ ] First')
  assert.equal(await readFile(keyboardFile, 'utf8'), reordered)
  await page.keyboard.press('Enter')
  assert.equal(await editor.inputValue(), 'First')
  await editor.fill('First revised')
  await editor.press('Control+Enter')
  await ui.locator('article:focus').filter({ hasText: 'First revised' }).waitFor()
  assert.equal(await readFile(keyboardFile, 'utf8'), reordered.replace('First', 'First revised'))
  await first.getByLabel('Card completion').click()
  await ui.locator('article:focus input:checked').waitFor()
  assert.ok(await focused(first))
  assert.equal(await readFile(keyboardFile, 'utf8'), reordered.replace('[ ] First', '[x] First revised'))
  await page.keyboard.press('Enter')
  assert.equal(await editor.inputValue(), 'First revised')
  await editor.press('Escape')
  await first.getByLabel('Card actions').click()
  await item('Archive…').click()
  await btn('Archive').click()
  await btn('Archive (1)').click()
  await ui.locator('#archive article').getByText('First revised').waitFor()
  assert.equal(await ui.getByLabel('Restore to').locator('option:checked').innerText(), 'Queue')
  await btn('Restore').click()
  await ui.locator('.lanes article:focus').filter({ hasText: 'First revised' }).waitFor()
  assert.ok(await focused(first))
  assert.doesNotMatch(await readFile(keyboardFile, 'utf8'), /kanban:from/)
  console.log(
    'PASS unreferenced Alt+Down → Enter, edit and toggle all return focus to the intended card',
  )
  await btn('Northwind').click()
  await ui.getByText('design partners').waitFor()
  await picker.selectOption(archive)
  await ui.getByText(/Companion archive/).waitFor()
  assert.equal(await btn('Card actions').count(), 0)
  delay = true
  await btn('Field notes').click()
  await btn('Northwind').click()
  await wait(750)
  assert.equal(await picker.inputValue(), archive)
  await ui.getByText(/Companion archive/).waitFor()
  await picker.selectOption('Delivery.md')
  await ui.getByText('design partners').waitFor()
  await option('Default columns…')
  await ui.getByLabel('Column 1').fill('Archive ^id')
  await btn('Save defaults').click()
  await ui.locator('dialog[open] [role=alert]').filter({ hasText: 'Remove ^ref' }).waitFor()
  assert.equal(await ui.getByLabel('Column 1').inputValue(), 'Archive ^id')
  assert.equal(prefs.columns, undefined)
  // Bypass page validation to check the bundled service's own create boundary.
  const pair = { id: empty.id, directory: empty.directory }
  const post = (path, data) =>
    fetch(url + path, { method: 'POST', headers: auth, body: JSON.stringify(data) })
  const { binding } = await (await post('/scan', pair)).json()
  for (const columns of [
    ['Archive ^id', 'Ready'],
    ['Queue ^id', 'Queue'],
  ]) {
    const response = await post('/create', {
      ...pair,
      binding,
      name: 'Rejected.md',
      title: 'Test',
      columns,
    })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /Remove \^ref/)
    assert.deepEqual(await readdir(empty.directory), [])
  }
  await ui.getByLabel('Column 1').fill('New ideas')
  storageGate = Promise.withResolvers()
  await btn('Save defaults').click()
  await frozen()
  assert.equal(prefs.columns, undefined)
  storageGate.resolve()
  await ui.getByText(/Defaults write failed/).waitFor()
  assert.ok(await focused(ui.getByLabel('Column 1')))
  assert.deepEqual(
    await ui.locator('dialog input').evaluateAll((fields) => fields.map((e) => e.value)),
    ['New ideas', ...defaults.slice(1)],
  )
  await btn('Save defaults').click()
  await ui.locator('dialog').waitFor({ state: 'detached' })
  assert.ok(await focused(btn('Board options')))
  assert.deepEqual(prefs.columns, ['New ideas', ...defaults.slice(1)])
  await option('Create board…')
  await ui.getByLabel('Project', { exact: true }).selectOption(empty.id)
  const collision = join(empty.directory, 'Collision.md')
  await writeFile(collision, 'untouched')
  const filename = ui.getByLabel('Filename')
  await filename.fill('Collision.md')
  createGate = Promise.withResolvers()
  await btn('Create board').click()
  await frozen()
  createGate.resolve()
  await ui.getByText(/Already exists/).waitFor()
  assert.ok(await focused(filename))
  assert.equal(await filename.inputValue(), 'Collision.md')
  assert.equal(await ui.getByLabel('Project', { exact: true }).inputValue(), empty.id)
  assert.equal(await readFile(collision, 'utf8'), 'untouched')
  await filename.fill('Research_kanban.md')
  createGate = Promise.withResolvers()
  await btn('Create board').click()
  await frozen()
  createGate.resolve()
  await ui.getByText('New ideas', { exact: true }).waitFor()
  assert.deepEqual(await ui.locator('.heading strong').allTextContents(), [
    'New ideas',
    ...defaults.slice(1),
  ])
  assert.equal(await ui.locator('.lane .add:enabled').count(), defaults.length)
  console.log(
    'PASS invalid ^ref defaults retained; service rejected creation without files; corrected board editable',
  )
  assert.equal(await single.innerText(), 'Research_kanban.md')
  assert.ok(await focused(single))
  assert.equal(await picker.count(), 0)
  assert.equal(
    await readFile(join(empty.directory, 'Research_kanban.md'), 'utf8'),
    initial('Research', ['New ideas', ...defaults.slice(1)]),
  )
  console.log(
    'PASS delayed defaults and create submissions freeze all controls, retain failed inputs, restore focus and retry',
  )
  await option('Create board…')
  await filename.fill('Second.md')
  await btn('Create board').click()
  await picker.waitFor()
  assert.equal(await picker.inputValue(), 'Second.md')
  assert.equal(await picker.locator('option').count(), 2)
  assert.ok(await focused(picker))
  await option('Refresh')
  await ui.getByText('Up to date', { exact: true }).waitFor()
  assert.equal(await picker.inputValue(), 'Second.md')
  await btn('Column actions New ideas').click()
  await item('Remove empty column…').click()
  await ui.getByText('Remove this empty column?').waitFor()
  await btn('Cancel').click()
  assert.equal(
    await readFile(join(empty.directory, 'Second.md'), 'utf8'),
    initial('Research', ['New ideas', ...defaults.slice(1)]),
  )
  console.log(
    'PASS single and archive-only filename, second-board picker and refresh; empty-column removal cancellation',
  )
  await btn('Northwind').click()
  await ui.getByText('design partners').waitFor()
  assert.equal(await readFile(file, 'utf8'), sample)
  console.log(
    'PASS simulated iframe, real SDK and bundled loopback service: discovery, layouts, read-only archive, stale response, defaults, create',
  )
  const saved = async () =>
    ui
      .getByRole('status')
      .getByText('Saved', { exact: true })
      .or(ui.locator('[role=status]').filter({ hasText: 'Saved' }))
      .first()
      .waitFor()
  const lane = (n) => ui.locator('.lane').nth(n)
  const card = (id) => ui.locator(`[id="^${id}"]`)
  const act = (id) => card(id).getByLabel('Card actions').click()
  const guide = join(primary.directory, 'docs', 'Guide.md')
  await mkdir(join(primary.directory, 'docs'))
  await writeFile(guide, '# Guide\n\n## Get started\n\n<script>throw Error("not markup")</script>')
  const withLinks =
    sample.replace(
      'Mobile navigation',
      '[Site](https://example.org/docs) [Guide](docs/Guide.md#get-started) [[kanban/Delivery_done#^start|Kickoff]]',
    ) + '\n***\n\n## Archive\n\n- [x] [Design](docs/Guide.md#get-started) ^design\n'
  await writeFile(file, withLinks)
  await option('Refresh')
  const link = (name) => ui.getByRole('link', { name, exact: true })
  await link('Site').waitFor()
  await link('Site').click()
  assert.deepEqual(opened, ['https://example.org/docs'])
  assert.equal(await link('Site').evaluate((el) => getComputedStyle(el).cursor), 'pointer')
  await link('Guide').dragTo(card('intro'))
  assert.equal(await readFile(file, 'utf8'), withLinks)
  await link('Guide').press('Enter')
  await ui.getByText(/Document previews are off/).waitFor()
  await btn('Copy path').click()
  await ui.getByText('Copied', { exact: true }).waitFor()
  assert.deepEqual(copied, [guide + '#get-started'])
  await btn('Close').click()
  await writeFile(join(dir, 'linked-documents.json'), config)
  await link('Guide').click()
  await ui.locator('dialog mark').waitFor()
  assert.equal(await ui.locator('dialog mark').innerText(), '## Get started')
  assert.equal(await ui.locator('dialog script').count(), 0)
  await snap('linked-document')
  await ui.locator('dialog').click({ position: { x: 10, y: 10 } })
  await ui.locator('dialog mark').click()
  await page.mouse.click(30, 25)
  await ui.locator('dialog').waitFor({ state: 'detached' })
  await link('Guide').click()
  await ui.locator('dialog mark').waitFor()
  await page.keyboard.press('Escape')
  await btn('Archive (1)').click()
  await link('Design').click()
  await ui.locator('dialog mark').waitFor()
  await btn('Close').click()
  await btn('Active').click()
  await link('Kickoff').click()
  await ui.locator('[id="^start"]:focus').waitFor()
  assert.equal(await picker.inputValue(), archive)
  assert.equal(
    await readFile(join(primary.directory, archive), 'utf8'),
    sample.replace('Interview', 'Archived'),
  )
  await writeFile(file, sample)
  await picker.selectOption('Delivery.md')
  await ui.getByText('Mobile navigation').waitFor()
  console.log(
    'PASS web links, document grants, copy fallback, anchored text, drag isolation and archive jumps',
  )
  await lane(0).getByText('＋ Add card').click()
  await editor.fill('Review balance ->\n- [ ] Investigate\n')
  await editor.press('Control+Enter')
  await ui.getByText('Review balance ->').waitFor()
  const added = await readFile(file, 'utf8')
  const [, addedRef] = /Review balance -> \^([\w-]+)\n  - \[ \] Investigate/.exec(added)
  await act(addedRef)
  await item('Edit').click()
  assert.equal(await editor.inputValue(), 'Review balance ->\n- [ ] Investigate')
  assert.equal(await card(addedRef).locator('.cardline, .ref').count(), 0)
  await editor.fill('Review -> approve\n-> details\n- [ ] Investigate\n\n')
  await editor.press('Control+Enter')
  await card(addedRef).getByText('Review -> approve').waitFor()
  assert.equal(
    await readFile(file, 'utf8'),
    added
      .replace('Review balance ->', 'Review -> approve')
      .replace('  - [ ] Investigate', '  -> details\n  - [ ] Investigate'),
  )
  console.log('PASS ref-free edit in place, arrows, trailing returns and stable checklist ownership')
  await card('tiers').focus()
  await card('tiers').press('Alt+ArrowUp')
  await lane(0).locator('article').first().filter({ hasText: 'pricing tiers' }).waitFor()
  await act('intro')
  await item('Move to…').click()
  await item('Done · complete').click()
  await ui.getByText(/Finish all subtasks/).waitFor()
  await ui.getByLabel(/Send discussion guide/).click()
  await saved()
  await act('intro')
  await item('Move to…').click()
  await item('Verification').click()
  await lane(3).getByText('design partners').waitFor()
  assert.match(await readFile(file, 'utf8'), /## Verification[\s\S]*- \[ \] Interview/)
  await card('tiers').dragTo(card('sync'), { sourcePosition: { x: 5, y: 5 } })
  await lane(1).getByText('pricing tiers').waitFor()
  await card('tiers').press('Enter')
  await editor.fill('A draft')
  assert.equal(await ui.locator('article input:enabled').count(), 0)
  await ui.locator('.lanes').evaluate((e) => {
    e.scrollLeft = 100
  })
  const x = await ui.locator('.lanes').evaluate((e) => e.scrollLeft)
  assert.ok(x > 0)
  await option('Refresh')
  await ui.locator('[role=status]').filter({ hasText: 'Up to date' }).waitFor()
  assert.equal(await editor.inputValue(), 'A draft')
  assert.equal(await ui.locator('.lanes').evaluate((e) => e.scrollLeft), x)
  assert.equal(await btn('Field notes').isDisabled(), true)
  const changed = (await readFile(file, 'utf8')).replace('pricing tiers', 'external price')
  await writeFile(file, changed)
  await ui.locator('body').evaluate((e) => e.ownerDocument.defaultView.dispatchEvent(new Event('focus')))
  await ui.getByText(/The board changed/).waitFor()
  assert.equal(await editor.inputValue(), 'A draft')
  assert.equal(await btn('Save').isDisabled(), true)
  await snap('draft-conflict')
  await btn('Cancel & reload').click()
  await ui.getByText('external price').waitFor()
  assert.equal(await readFile(file, 'utf8'), changed)
  await writeFile(file, changed.replace('external price', 'visible update'))
  await ui.getByText('visible update').waitFor({ timeout: 8000 })
  await card('tiers').press('Enter')
  await editor.fill('Final version')
  await btn('Save').click()
  await ui.getByText('Final version').waitFor()
  assert.match(await readFile(file, 'utf8'), /Final version \^tiers/)
  await act('tiers')
  await item('Delete…').click()
  await btn('Delete').click()
  await card('tiers').waitFor({ state: 'detached' })
  assert.doesNotMatch(await readFile(file, 'utf8'), /\^tiers/)
  assert.ok(events.includes(true) && events.at(-1) === false)
  const tabLabels = () => ui.locator('nav button').allTextContents()
  const beforeTabs = await tabLabels()
  await btn('Studio').dragTo(btn('Northwind'), { targetPosition: { x: 4, y: 12 } })
  const ordered = ['Studio', ...beforeTabs.filter((label) => label !== 'Studio')]
  assert.deepEqual(await tabLabels(), ordered)
  assert.equal(await btn('Northwind').getAttribute('aria-pressed'), 'true')
  assert.equal(await picker.inputValue(), 'Delivery.md')
  await btn('Northwind').press('Alt+ArrowRight')
  ;[ordered[1], ordered[2]] = [ordered[2], ordered[1]]
  assert.deepEqual(await tabLabels(), ordered)
  assert.ok(await focused(btn('Northwind')))
  await option('Refresh')
  await ui.getByText('Up to date', { exact: true }).waitFor()
  assert.deepEqual(await tabLabels(), ordered)
  await page.reload()
  await ui.getByText('design partners').waitFor()
  assert.deepEqual(await tabLabels(), ordered)
  assert.equal(await btn('Northwind').getAttribute('aria-pressed'), 'true')
  console.log('PASS pointer and keyboard project order, unchanged selection, refresh and reload')
  await option('Default columns…')
  assert.equal(await ui.getByLabel('Column 1').inputValue(), 'New ideas')
  assert.deepEqual(issues, [])
  console.log(
    'PASS keyboard, drag/drop, completion gate, draft conflict, scroll, focus/interval reload, save/delete, leave guard and storage restore',
  )
} finally {
  await browser?.close()
  service.kill()
  server.close()
  await rm(dir, { recursive: true, force: true })
}
