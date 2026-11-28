// Control layout restore (Owner 11-17, plan first): real-app captures of the New UI Control
// screen in the same state, with the layout facts the owner's rules check: scroll bars, the header
// status on one line, the preview's share of the window, and the Jog home rows.
// Usage: node tools/capture/control-layout-restore.mjs <outDir> [baseUrl]
// The dev server must already run (npx vite --port 5199 --strictPort).
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'tools/capture/out/control-layout-restore')
const baseUrl = process.argv[3] || 'http://127.0.0.1:5199/'
const repoRoot = path.resolve('.')
const sizes = (process.env.SIZES || '1680x979,1680x1050,3840x2160').split(',').map(s => s.split('x').map(Number))
fs.mkdirSync(out, { recursive: true })

async function closeHome(page) {
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({ state: 'visible', timeout: 10000 }) } catch { return }
  await home.locator('[data-kit-close]').click()
}

const facts = () => {
  const box = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const scrollers = [...document.querySelectorAll('*')].filter(el => {
    if (!visible(el)) return false
    const s = getComputedStyle(el)
    const y = (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1
    const x = (s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1
    return y || x
  }).map(el => ({
    what: el.closest('[data-module]')?.dataset.module ?? el.closest('[data-testid]')?.dataset.testid ?? el.className.toString().slice(0, 60),
    cls: el.className.toString().slice(0, 80), box: box(el), over: el.scrollHeight - el.clientHeight,
  }))
  const canvas = document.querySelector('.control-preview-wrap canvas')
  const status = document.querySelector('[data-testid="control-next-action"]')
  const homes = [...document.querySelectorAll('[data-module="jog"] button')].filter(visible)
    .filter(b => /home|safe|unlock/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))
    .map(b => ({ label: (b.textContent || b.getAttribute('aria-label') || '').trim(), ...box(b) }))
  const modules = Object.fromEntries([...document.querySelectorAll('[data-module]')].filter(visible).map(el => [el.dataset.module, box(el)]))
  // WCAG contrast of every visible text run in Control against the colour actually behind it
  const rgb = c => { const m = (c.match(/[\d.]+/g) || []).map(Number); if (/^color\(srgb/.test(c)) return [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1]; return m.length ? m : [0, 0, 0, 0] }
  const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if ((c[3] ?? 1) > 0.5) return c } return [11, 13, 18] }
  const pairs = []
  for (const el of document.querySelectorAll('.ui2-control-run *, .ui2-control-machinebar *')) {
    if (!visible(el) || el.closest('svg, canvas')) continue
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())
    if (!own) continue
    const s = getComputedStyle(el)
    if (el.matches(':disabled, [aria-disabled="true"]') || el.closest(':disabled')) continue
    const fg = rgb(s.color), bg = bgOf(el)
    const a = fg[3] ?? 1, mix = fg.slice(0, 3).map((v, i) => v * a + bg[i] * (1 - a))
    const [l1, l2] = [lum(mix), lum(bg)].sort((x, y) => y - x)
    const ratio = (l1 + 0.05) / (l2 + 0.05)
    const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && +s.fontWeight >= 700)
    pairs.push({ text: el.textContent.trim().slice(0, 30), ratio: +ratio.toFixed(2), need: large ? 3 : 4.5, fg: s.color, module: el.closest('[data-module]')?.dataset.module ?? 'bar' })
  }
  pairs.sort((x, y) => (x.ratio - x.need) - (y.ratio - y.need))
  return {
    contrastFails: pairs.filter(p => p.ratio < p.need).length,
    contrastWorst: pairs.slice(0, 8),
    viewport: { w: innerWidth, h: innerHeight },
    pageScroll: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth,
    scrollers,
    canvas: canvas ? box(canvas) : null,
    previewShare: canvas ? +((canvas.getBoundingClientRect().width * canvas.getBoundingClientRect().height) / (innerWidth * innerHeight)).toFixed(3) : 0,
    statusLine: status ? box(status) : null,
    homes, modules,
  }
}

const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })
const report = []
try {
  for (const [width, height] of sizes) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    if (process.env.THEME) await page.addInitScript(t => { try { localStorage.setItem('liencam.ui2.theme', t) } catch { /* private window */ } }, process.env.THEME)
    await page.goto(baseUrl)
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page)
    await closeHome(page)
    if (!process.env.THEME) await page.evaluate(async () => {
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
    })
    await page.getByTestId('ui2-tab-control').click()
    if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
    await page.getByTestId('control-kind-select').selectOption('simulator')
    await page.getByTestId('control-connect').click()
    await page.getByTestId('control-disconnect').waitFor()
    if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
    await page.getByTestId('control-home').click()
    await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
    // the operator's own screen: six macros (Clamp pause, Park 1-4, Tool change) and every work offset shown
    await page.evaluate(async () => {
      const { useMachineActions } = await import('/src/store/machineActionsStore.ts')
      const { controlMachine } = await import('/src/store/index.ts')
      const st = window.__camStore.getState()
      const id = (controlMachine ? controlMachine(st)?.id : st.projectMachine?.id) ?? 'default'
      const add = useMachineActions.getState().addCustom
      for (const label of ['Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change'])
        add(id, { id: `cap-${label}`, label, color: label === 'Tool change' ? 'green' : label === 'Clamp pause' ? 'amber' : 'cyan', lines: ['G4 P0'] })
    })
    if (await page.getByTestId('control-offsets-show-all').count()) await page.getByTestId('control-offsets-show-all').click()
    await page.getByTestId('control-file-input').setInputFiles(path.join(repoRoot, 'examples/gcode/02-toe-clamps-uccnc.nc'))
    await page.mouse.move(1, 1)
    await page.waitForTimeout(2500)
    const name = `control-${width}x${height}`
    await page.screenshot({ path: path.join(out, `${name}.png`), animations: 'disabled' })
    let f = await page.evaluate(facts)
    report.push({ name, ...f, errors })
    if (process.env.RUN_STATE !== '0') {
      // the same screen while the program runs in the simulator (air), up to its first hold or 12 s
      await page.getByTestId('control-cyclestart').click()
      await page.waitForTimeout(12000)
      await page.mouse.move(1, 1)
      const run = `${name}-running`
      await page.screenshot({ path: path.join(out, `${run}.png`), animations: 'disabled' })
      const g = await page.evaluate(facts)
      report.push({ name: run, ...g, errors })
      console.log(run, JSON.stringify({ scrollers: g.scrollers.map(s => `${s.what}:${s.over}`), status: g.statusLine }))
    }
    if (process.env.DUMP) f.dump = await page.evaluate(sel => {
      const walk = (el, d) => [...el.children].flatMap(c => {
        const r = c.getBoundingClientRect(); if (!r.height) return []
        const me = `${'  '.repeat(d)}${c.tagName.toLowerCase()}.${c.className.toString().split(' ').slice(0, 2).join('.')} h=${Math.round(r.height)} w=${Math.round(r.width)} y=${Math.round(r.y)} pad=${getComputedStyle(c).padding} mh=${getComputedStyle(c).minHeight} fx=${getComputedStyle(c).flex}`
        return d < 3 ? [me, ...walk(c, d + 1)] : [me]
      })
      return [...document.querySelectorAll(sel)].flatMap(el => walk(el, 0))
    }, process.env.DUMP)
    console.log(name, JSON.stringify({ scrollers: f.scrollers.map(s => `${s.what}:${s.over}`), canvas: f.canvas, share: f.previewShare, status: f.statusLine }))
    await page.close()
  }
} finally {
  await browser.close()
}
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(report, null, 2) + '\n')
