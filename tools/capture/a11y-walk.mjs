// P11-8: the accessibility walk of the main flows (Setup, Design, Toolpath, Control) in the dark
// and light themes, through the shipping New UI with the Full Suite example open:
//   1. axe-core (WCAG 2.1 A/AA + best practice) on each tab,
//   2. a keyboard-only Tab walk: every stop shows a focus ring and has a spoken name,
//   3. rendered text contrast (4.5:1, 3:1 for large text) over solid panel grounds.
// axe-core is not a project dependency: `npm i --no-save axe-core@4.10.3` first.
// Usage: node tools/capture/a11y-walk.mjs [--url http://localhost:5173/] [--out .test-scratch/a11y-walk]
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import { dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS, withViteCaptureServer } from './lib/harness.mjs'
import { openKit, enterTab, waitForShell, setLook } from './lib/newui.mjs'

const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
const out = path.resolve(arg('--out') ?? '.test-scratch/a11y-walk')
fs.mkdirSync(out, { recursive: true })
let axeSource
try { axeSource = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8') } catch {
  console.error('axe-core is missing: run npm i --no-save axe-core@4.10.3'); process.exit(2)
}
const FILE = path.resolve('Example Projects/Full Suite.camproject')
const TABS = ['setup', 'design', 'toolpath', 'control']

async function walk(baseUrl) {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, executablePath: process.env.LIENCAM_CHROMIUM })
  const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' }); await waitForShell(page, 180000)
  await dismissMachineModal(page); await closeHomeWindow(page)
  await openKit(page, FILE); await closeHomeWindow(page)
  const report = {}
  for (const theme of ['dark', 'light']) {
    await setLook(page, { theme, scale: 1 })
    for (const tab of TABS) {
      await enterTab(page, tab); await page.waitForTimeout(800)
      await page.evaluate(axeSource)
      const axe = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }))
        .violations.map(v => ({ id: v.id, impact: v.impact, count: v.nodes.length, targets: v.nodes.slice(0, 5).map(n => n.target.join(' ')) })))
      const contrast = await page.evaluate(lowContrastText)
      await page.evaluate(() => document.activeElement?.blur())
      const stops = []
      for (let i = 0; i < 400; i++) {
        await page.keyboard.press('Tab')
        const f = await page.evaluate(() => {
          const e = document.activeElement; if (!e || e === document.body) return null
          const cs = getComputedStyle(e)
          const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none'
          const labelled = e.getAttribute('aria-labelledby')
          const name = e.getAttribute('aria-label') || (labelled && document.getElementById(labelled)?.textContent) || e.getAttribute('title') || e.labels?.[0]?.textContent || (e.textContent || '').trim() || e.getAttribute('placeholder') || ''
          return { el: e.tagName.toLowerCase() + (e.dataset.testid ? `#${e.dataset.testid}` : ''), name: name.trim().slice(0, 40), ring }
        })
        if (f === null || stops.some(s => s.el === f.el && s.name === f.name)) break
        stops.push(f)
      }
      const row = { axe, lowContrast: contrast, tabStops: stops.length, noRing: stops.filter(s => !s.ring), noName: stops.filter(s => s.name === '') }
      report[`${theme}-${tab}`] = row
      await page.screenshot({ path: path.join(out, `${theme}-${tab}-1680x979.png`) })
      console.log(`${theme.padEnd(5)} ${tab.padEnd(8)} axe ${axe.map(v => `${v.id}:${v.count}`).join(' ') || 'clean'} | contrast ${contrast.length} | tab stops ${stops.length}, no ring ${row.noRing.length}, no name ${row.noName.length}`)
    }
  }
  fs.writeFileSync(path.join(out, 'a11y-walk.json'), JSON.stringify(report, null, 1))
  await browser.close()
}

/** Text over a solid ground below WCAG AA (runs in the page). Text over the 3D view is skipped. */
function lowContrastText() {
  const parse = s => {
    const srgb = s.match(/color\(srgb ([^)]+)\)/)   // color-mix() computes to color(srgb r g b / a), 0..1
    if (srgb) { const p = srgb[1].split(/[ /]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1] }
    const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]
  }
  const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const over = (top, bot) => { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + bot[i] * (1 - a)).concat(1) }
  const ground = el => {
    const stack = []
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (e.tagName === 'CANVAS' || (cs.backgroundImage !== 'none' && !cs.backgroundImage.startsWith('linear'))) return null
      const c = parse(cs.backgroundColor); if (c && c[3] > 0) { stack.push(c); if (c[3] >= 0.99) break }
    }
    if (!stack.length || stack[stack.length - 1][3] < 0.99) return null
    let c = stack.pop(); while (stack.length) c = over(stack.pop(), c); return c
  }
  const found = [], seen = new Set()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement
    if (!walker.currentNode.textContent.trim() || !el || seen.has(el)) continue
    seen.add(el)
    const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || el.closest('[disabled],[aria-disabled=true],[aria-hidden=true]')) continue
    let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity)
    const bg = ground(el); if (!bg || op < 0.05) continue
    const fg0 = parse(cs.color); if (!fg0) continue
    const fg = over([fg0[0], fg0[1], fg0[2], fg0[3] * op], bg)
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a), ratio = (hi + 0.05) / (lo + 0.05)
    const size = parseFloat(cs.fontSize), need = size >= 24 || (Number(cs.fontWeight) >= 700 && size >= 18.66) ? 3 : 4.5
    if (ratio < need) found.push({ ratio: Math.round(ratio * 100) / 100, need, text: walker.currentNode.textContent.trim().slice(0, 30), where: el.closest('[data-testid]')?.dataset.testid })
  }
  return found
}

const url = arg('--url')
if (url) await walk(url)
else await withViteCaptureServer({ port: 5199, repoRoot: process.cwd(), timeoutMs: 180000, watch: false }, ({ baseUrl }) => walk(baseUrl))
