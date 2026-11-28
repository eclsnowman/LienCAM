#!/usr/bin/env node
// Real-app captures of every workspace, for the reference-screen gate (docs/design/references/README.md).
// Not part of the test gate. Run deliberately, once on main and once on your branch, then compare:
//
//   node tools/capture/workspaces.mjs shoot --out <dir> [--sizes 1680x979,1680x1050,3840x2160]
//        [--only control,control-offsets] [--port 5231 | --base-url http://127.0.0.1:5199/]
//   node tools/capture/workspaces.mjs compare --main <dir> --branch <dir> --out <dir> [--only ...]
//
// shoot: starts this checkout's own Vite on --port (default 5231) unless --base-url names a running
// one, drives the shipping New UI the way an operator does, and writes <screen>-<W>x<H>.png plus
// manifest.json (commit, sizes, scroll bars, page errors). Default size is 1680x979 at DPR 1 (the
// owner's screen); add the other two check sizes with --sizes. The Chromium binary comes from
// PW_CHROMIUM (e.g. /opt/pw-browsers/chromium) when the Playwright cache does not have it.
//
// compare: for each screen and size writes compare-<screen>-<W>x<H>.png (main | branch | approved
// reference, or "no reference yet"), copies the two real screens as main-/branch-<screen>-<W>x<H>.png
// (the card pictures), and writes compare.md, the block that goes in the PR body under SCREENS.
// Sizes the main run did not take are left out.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isMain } from '../lib/is-main.mjs'
import { census, checkTier } from '../lib/type-census.mjs'
import { CONTROL_MACHINE_SCREENS, CONTROL_MACHINE_TYPE, MACHINE_WINDOW_SCREENS, controlMachineJourney, machineWindowJourney } from './lib/machine-screens.mjs'
import { ALLOWED_SCROLL, scrollKind, SCREENS, CHECK_SIZES, DEFAULT_SIZE, REFERENCES_DIR, referenceFile, sizeName } from '../lib/ui-references.mjs'

export const DEFAULT_PORT = 5231
const SAMPLE_PROJECT = 'examples/02-toe-clamps/toe-clamps.camproject'
const SAMPLE_GCODE = 'examples/gcode/02-toe-clamps-uccnc.nc'

function parseArgs(argv) {
  const o = { cmd: argv[0], sizes: [DEFAULT_SIZE], only: null, port: DEFAULT_PORT, baseUrl: null, out: null, main: null, branch: null }
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i]
    if (a === '--out') o.out = path.resolve(v())
    else if (a === '--sizes') o.sizes = v().split(',').map(s => s.trim()).filter(Boolean)
    else if (a === '--all-sizes') o.sizes = CHECK_SIZES.map(sizeName)
    else if (a === '--only') o.only = v().split(',').map(s => s.trim()).filter(Boolean)
    else if (a === '--port') o.port = Number(v())
    else if (a === '--base-url') o.baseUrl = v()
    else if (a === '--main') o.main = path.resolve(v())
    else if (a === '--branch') o.branch = path.resolve(v())
    else throw new Error(`unknown argument ${a}`)
  }
  for (const s of o.sizes) if (!/^\d+x\d+$/.test(s)) throw new Error(`size must be WxH, got ${s}`)
  if (o.only) for (const id of o.only) if (!SCREENS.some(s => s.id === id) && !EXTRA_SCREENS.includes(id)) throw new Error(`unknown screen ${id}; screens: ${[...SCREENS.map(s => s.id), ...EXTRA_SCREENS].join(', ')}`)
  return o
}

/** Screens past the gated SCREENS list: the Machine window pages and Control's Machine tab areas (P5-3). */
const EXTRA_SCREENS = [...MACHINE_WINDOW_SCREENS, ...CONTROL_MACHINE_SCREENS]

const wanted = (o, id) => !o.only || o.only.includes(id)

async function launchBrowser() {
  const { chromium } = await import('playwright')
  const { CHROMIUM_CAPTURE_ARGS } = await import('./lib/harness.mjs')
  const executablePath = process.env.PW_CHROMIUM || undefined
  return chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(executablePath ? { executablePath } : {}) })
}

// ---------- layout facts read from the live page ----------

/** Scroll bars the operator would see, and whether the whole page scrolls. Runs in the page. */
function layoutFacts(allowed) {
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const scrollers = [...document.querySelectorAll('*')].filter(el => {
    if (!visible(el)) return false
    const s = getComputedStyle(el)
    const y = (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1
    const x = (s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1
    return y || x
  }).map(el => {
    // The shape of what scrolls, for scrollKind(): how many items, how many share the commonest
    // tag+class, and the median item height.
    const kids = [...el.children].filter(visible)
    const sig = c => `${c.tagName}.${c.className.toString().split(' ')[0]}`
    const counts = {}
    for (const c of kids) counts[sig(c)] = (counts[sig(c)] || 0) + 1
    const heights = kids.map(c => c.getBoundingClientRect().height).sort((a, b) => a - b)
    return {
      what: el.closest('[data-module]')?.dataset.module ?? el.closest('[data-testid]')?.dataset.testid ?? el.className.toString().slice(0, 60),
      element: el.dataset.testid ?? el.className.toString().split(' ')[0],
      over: Math.max(el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth),
      allowedBy: allowed.find(a => el.closest(a.within))?.rule ?? null,
      items: kids.length,
      sameShare: kids.length ? Math.max(...Object.values(counts)) / kids.length : 0,
      itemHeight: heights.length ? Math.round(heights[heights.length >> 1]) : 0,
    }
  })
  return {
    viewport: { w: innerWidth, h: innerHeight },
    pageScroll: document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1,
    scrollers,
    // Where each Control module sits (y, height), so a PR can say where freed rows went.
    modules: Object.fromEntries([...document.querySelectorAll('[data-module]')].filter(visible).map(el => {
      const r = el.getBoundingClientRect()
      return [el.dataset.module, { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }]
    })),
  }
}

// ---------- the two operator journeys ----------

async function settle(page) {
  await page.mouse.move(1, 1)
  await page.waitForTimeout(1500)
}

async function darkTheme(page) {
  await page.evaluate(async () => {
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    useUiPrefs.getState().setUiColorMode('dark')
  })
}

/** Main (the Home window at launch), then the sample project in Setup, Design and Toolpath. */
async function camJourney(page, o, shot) {
  const nav = await import('./lib/newui.mjs')
  const { dismissMachineModal } = await import('./lib/harness.mjs')
  await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
  await nav.waitForShell(page)
  await dismissMachineModal(page)
  await darkTheme(page)
  if (wanted(o, 'main')) {
    await page.getByTestId('ui2-start-window').waitFor({ timeout: 30_000 })
    await shot('main')
  }
  if (!['setup', 'design', 'toolpath'].some(id => wanted(o, id))) return
  await nav.openKit(page, path.resolve(SAMPLE_PROJECT))
  for (const id of ['setup', 'design', 'toolpath']) {
    if (!wanted(o, id)) continue
    await nav.enterTab(page, id)
    if (id === 'toolpath') await nav.waitForToolpaths(page).catch(error => { throw new Error(`toolpath: ${error.message}`) })
    await shot(id)
  }
}

/** Control as the layout restore shoots it: simulator connected, homed, six macros, every offset
 *  shown, the toe-clamps program loaded; then each Control tab in that same state. */
async function controlJourney(page, o, shot) {
  const { dismissMachineModal, closeHomeWindow } = await import('./lib/harness.mjs')
  await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
  await dismissMachineModal(page)
  await page.getByTestId('ui2-start-window').waitFor({ timeout: 30_000 }).catch(() => {})
  await closeHomeWindow(page)
  await darkTheme(page)
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60_000 })
  await page.evaluate(async () => {
    const { useMachineActions } = await import('/src/store/machineActionsStore.ts')
    const { controlMachine } = await import('/src/store/index.ts')
    const st = window.__camStore.getState()
    const id = (controlMachine ? controlMachine(st)?.id : st.projectMachine?.id) ?? 'default'
    const add = useMachineActions.getState().addCustom
    for (const label of ['Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change'])
      add(id, { id: `cap-${label}`, label, color: 'cyan', lines: ['G4 P0'] })
  })
  if (await page.getByTestId('control-offsets-show-all').count()) await page.getByTestId('control-offsets-show-all').click()
  await page.getByTestId('control-file-input').setInputFiles(path.resolve(SAMPLE_GCODE))
  for (const screen of SCREENS.filter(s => s.workspace === 'control')) {
    if (!wanted(o, screen.id)) continue
    await openControlView(page, screen.view)
    await shot(screen.id, screen.view === 'machine' ? CONTROL_MACHINE_TYPE : undefined)
  }
}

/** The view buttons in the tab row, or the one select a compact window draws instead. */
async function openControlView(page, view) {
  const button = page.getByTestId(`control-view-${view}`)
  if (await button.isVisible().catch(() => false)) await button.click()
  else await page.getByTestId('control-view-select').locator('select').selectOption(view)
  await page.waitForFunction(async v => {
    const { useControlView } = await import('/src/store/slices/control.ts')
    return useControlView.getState().view === v
  }, view, { timeout: 10_000 })
}

/** The Machine window over the New UI, every page (P5-3). Not in SCREENS: it has no approved reference yet. */
async function machineJourney(page, o, shot) {
  await machineWindowJourney(page, shot, id => wanted(o, id))
  if (CONTROL_MACHINE_SCREENS.some(id => wanted(o, id))) await controlMachineJourney(page, shot, id => wanted(o, id))
}

// ---------- shoot ----------

export async function shoot(o) {
  if (!o.out) throw new Error('shoot needs --out <dir>')
  rmSync(o.out, { recursive: true, force: true })
  mkdirSync(o.out, { recursive: true })
  const commit = gitOut(['rev-parse', 'HEAD'])
  const dirty = gitOut(['status', '--porcelain', '--', 'src']).length > 0
  const manifest = { commit, dirtySrc: dirty, takenAt: new Date().toISOString(), dpr: 1, sizes: o.sizes, shots: [] }
  const run = async baseUrl => {
    const browser = await launchBrowser()
    try {
      for (const size of o.sizes) {
        const [width, height] = size.split('x').map(Number)
        for (const journey of [camJourney, controlJourney, machineJourney]) {
          if (journey === machineJourney && o.only && !EXTRA_SCREENS.some(id => o.only.includes(id))) continue
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
          const errors = []
          page.on('pageerror', e => errors.push(e.message))
          const shot = async (id, type) => {
            await settle(page)
            const file = `${id}-${size}.png`
            await page.screenshot({ path: path.join(o.out, file), animations: 'disabled' })
            const raw = await page.evaluate(layoutFacts, ALLOWED_SCROLL)
            const facts = { ...raw, scrollers: raw.scrollers.filter(x => scrollKind(x) === 'layout'), listPanes: raw.scrollers.filter(x => scrollKind(x) === 'list'), allowedScroll: raw.scrollers.filter(x => scrollKind(x) === 'allowed') }
            // P5-3: the computed-style check over the screen's tier (tools/lib/type-census.mjs)
            const typeFindings = type ? checkTier(await page.evaluate(census, type.root), type.tier) : undefined
            manifest.shots.push({ screen: id, size, file, ...facts, pageErrors: [...errors], ...(type ? { typeTier: type.tier, typeFindings } : {}) })
            console.log(`${file}: ${facts.pageScroll ? 'PAGE SCROLLS' : 'page fits'}, ${facts.scrollers.length} scroll bar(s)${facts.scrollers.length ? ` (${facts.scrollers.map(x => `${x.what}/${x.element} +${x.over}px`).join(', ')})` : ''}, ${facts.listPanes.length} list pane(s)${facts.allowedScroll.length ? `, allowed by rule: ${facts.allowedScroll.map(x => `${x.what} +${x.over}px`).join(', ')}` : ''}${errors.length ? `, ${errors.length} page error(s)` : ''}${typeFindings ? `, type (${type.tier}): ${typeFindings.length ? `${typeFindings.length} FINDING(S)` : 'on scale'}` : ''}`)
          }
          try {
            await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
            await journey(page, o, shot)
          } finally { await page.close() }
        }
      }
    } finally { await browser.close() }
  }
  if (o.baseUrl) await run(o.baseUrl)
  else {
    const { withViteCaptureServer } = await import('./lib/provenance.mjs')
    await withViteCaptureServer({ port: o.port, timeoutMs: 180_000 }, ({ baseUrl }) => run(baseUrl))
  }
  writeFileSync(path.join(o.out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  const missing = [...SCREENS.map(s => s.id), ...EXTRA_SCREENS].filter(id => wanted(o, id)).map(id => ({ id })).flatMap(s => o.sizes.map(z => `${s.id}-${z}`))
    .filter(n => !manifest.shots.some(x => `${x.screen}-${x.size}` === n))
  if (missing.length) throw new Error(`not captured: ${missing.join(', ')}`)
  const offScale = manifest.shots.filter(x => x.typeFindings?.length)
  if (offScale.length) throw new Error(['type is off its tier (UI-DESIGN-RULES sections 3 and 5):', ...offScale.map(x => `${x.screen}-${x.size}: ${x.typeFindings.slice(0, 8).join('; ')}`)].join(String.fromCharCode(10)))
  console.log(`${manifest.shots.length} captures in ${o.out} (commit ${commit.slice(0, 10)}${dirty ? ', src has uncommitted changes' : ''})`)
  return manifest
}

function gitOut(args) {
  try { return execFileSync('git', args, { encoding: 'utf8' }).trim() } catch { return '' }
}

// ---------- compare ----------

const dataUrl = file => `data:image/png;base64,${readFileSync(file).toString('base64')}`

/** Lays the three real captures side by side in a page and measures how many pixels differ. */
async function composeAndMeasure(page, { mainFile, branchFile, refFile, title }) {
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#111;color:#eee;font:16px system-ui,sans-serif}
    .row{display:flex;gap:12px;padding:12px}
    figure{margin:0;flex:1}
    figcaption{padding:4px 0 8px;font-weight:600}
    img{width:100%;display:block;outline:1px solid #444}
    .none{aspect-ratio:var(--ar);display:flex;align-items:center;justify-content:center;outline:1px dashed #666;color:#aaa}
    h1{font-size:18px;margin:12px 12px 0}
  </style><h1>${title}</h1><div class="row">
    <figure><figcaption>main</figcaption><img id="a" src="${dataUrl(mainFile)}"></figure>
    <figure><figcaption>this branch</figcaption><img id="b" src="${dataUrl(branchFile)}"></figure>
    <figure><figcaption>approved reference</figcaption>${refFile ? `<img id="r" src="${dataUrl(refFile)}">` : '<div class="none">no reference approved yet</div>'}</figure>
  </div>`
  await page.setContent(html)
  await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0))
  const stats = await page.evaluate(() => {
    const pixels = img => {
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight
      const x = c.getContext('2d'); x.drawImage(img, 0, 0); return { w: c.width, h: c.height, d: x.getImageData(0, 0, c.width, c.height).data }
    }
    const differ = (p, q) => {
      if (p.w !== q.w || p.h !== q.h) return { sameSize: false, changed: 1 }
      let n = 0
      for (let i = 0; i < p.d.length; i += 4) {
        if (Math.abs(p.d[i] - q.d[i]) + Math.abs(p.d[i + 1] - q.d[i + 1]) + Math.abs(p.d[i + 2] - q.d[i + 2]) > 24) n++
      }
      return { sameSize: true, changed: +(n / (p.w * p.h)).toFixed(4) }
    }
    const a = pixels(document.getElementById('a')), b = pixels(document.getElementById('b'))
    const r = document.getElementById('r') ? pixels(document.getElementById('r')) : null
    return { width: a.w, height: a.h, mainVsBranch: differ(a, b), branchVsReference: r ? differ(b, r) : null }
  })
  const ar = `${stats.width} / ${stats.height}`
  await page.evaluate(v => document.body.style.setProperty('--ar', v), ar)
  return stats
}

const pct = v => `${(v * 100).toFixed(1)}%`

export async function compare(o) {
  if (!o.main || !o.branch || !o.out) throw new Error('compare needs --main <dir> --branch <dir> --out <dir>')
  const read = dir => JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const main = read(o.main), branch = read(o.branch)
  mkdirSync(o.out, { recursive: true })
  const rows = []
  const browser = await launchBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    for (const shot of branch.shots) {
      if (o.only && !o.only.includes(shot.screen)) continue
      if (!SCREENS.some(x => x.id === shot.screen)) continue
      if (!main.sizes.includes(shot.size)) continue
      const before = main.shots.find(s => s.screen === shot.screen && s.size === shot.size)
      if (!before) { rows.push({ shot, missing: 'no main capture of this screen' }); continue }
      const ref = referenceFile(shot.screen, shot.size)
      const refFile = existsSync(ref) ? ref : null
      const stats = await composeAndMeasure(page, {
        mainFile: path.join(o.main, before.file), branchFile: path.join(o.branch, shot.file), refFile,
        title: `${shot.screen} at ${shot.size}, DPR 1: main ${main.commit.slice(0, 10)} | branch ${branch.commit.slice(0, 10)}`,
      })
      const file = `compare-${shot.screen}-${shot.size}.png`
      const [w, h] = shot.size.split('x').map(Number)
      // Each third keeps the capture's own proportions; at 3840 wide the sheet is still readable.
      await page.setViewportSize({ width: Math.min(w, 1680) * 3 + 48, height: Math.round(h * Math.min(w, 1680) / w) + 90 })
      await page.screenshot({ path: path.join(o.out, file), fullPage: true })
      // The two real screens themselves, full size: these are what goes on the owner's card.
      const mainCopy = `main-${shot.file}`, branchCopy = `branch-${shot.file}`
      copyFileSync(path.join(o.main, before.file), path.join(o.out, mainCopy))
      copyFileSync(path.join(o.branch, shot.file), path.join(o.out, branchCopy))
      rows.push({ shot, before, file, refFile, stats, pictures: [mainCopy, branchCopy, file] })
    }
  } finally { await browser.close() }
  const md = compareMarkdown(rows, main, branch, o.out)
  writeFileSync(path.join(o.out, 'compare.md'), md)
  console.log(md)
  return rows
}

/** A picture's path as the PR names it: repo-relative when --out is inside this checkout. */
function shownPath(out, file) {
  const rel = path.relative(process.cwd(), path.join(out, file))
  return rel.startsWith('..') || path.isAbsolute(rel) ? file : rel.split(path.sep).join('/')
}

export function compareMarkdown(rows, main, branch, out = '.') {
  const lines = [
    `SCREENS: main ${main.commit.slice(0, 10)} vs branch ${branch.commit.slice(0, 10)}, DPR 1 (tools/capture/workspaces.mjs)`,
    '',
    'Scroll bars count pages, columns and cards. List panes (a list of short rows such as the G-code listing or the console history) scroll by design and are left out by rule (scrollKind in tools/lib/ui-references.mjs). A scroll bar inside an owner exception (ALLOWED_SCROLL: the machine definition screen, docs/UI-ARCHITECTURE.md) is shown as "allowed", not counted.',
    '',
    '| Screen | Size | Main vs branch | Branch vs reference | Scroll bars (main -> branch) | Picture |',
    '|---|---|---|---|---|---|',
  ]
  for (const r of rows) {
    if (r.missing) { lines.push(`| ${r.shot.screen} | ${r.shot.size} | ${r.missing} | | | |`); continue }
    const mb = r.stats.mainVsBranch.sameSize ? `${pct(r.stats.mainVsBranch.changed)} of pixels changed` : 'different size'
    const br = r.stats.branchVsReference ? (r.stats.branchVsReference.sameSize ? `${pct(r.stats.branchVsReference.changed)} differ` : 'different size') : 'no reference yet'
    const named = r.shot.scrollers.map(x => `${x.what}/${x.element}`).join(', ')
    const allowed = (r.shot.allowedScroll ?? []).map(x => `${x.what}`).join(', ')
    const sc = `${r.before.scrollers.length}${r.before.pageScroll ? '+page' : ''} -> ${r.shot.scrollers.length}${r.shot.pageScroll ? '+page' : ''}${named ? ` (${named})` : ''}${allowed ? `; allowed: ${allowed}` : ''}`
    lines.push(`| ${r.shot.screen} | ${r.shot.size} | ${mb} | ${br} | ${sc} | ${(r.pictures ?? [r.file]).map(f => shownPath(out, f)).join(' ')} |`)
  }
  return lines.join('\n') + '\n'
}

async function main(argv) {
  const o = parseArgs(argv)
  if (o.cmd === 'shoot') await shoot(o)
  else if (o.cmd === 'compare') await compare(o)
  else {
    console.log(`usage: workspaces.mjs shoot|compare ...  screens: ${SCREENS.map(s => s.id).join(', ')}; references in ${REFERENCES_DIR}`)
    return 2
  }
  return 0
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, error => { console.error(`workspaces: ${error.message}`); process.exitCode = 1 })
}
