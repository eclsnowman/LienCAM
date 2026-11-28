// P11-9 (WO-3484): every ribbon and menu icon readable at 16 px. Opens the real app (fixture plate,
// Toolpath) and, in each theme:
//   - sheet-<theme>.png: every command icon drawn by the real kit Icon at 16 px (DPR 1), each shown
//     again at 4x with its pixels kept square, so a person judges the pixels the screen shows;
//   - menu-<theme>-<w>x<h>.png: the 2D drop-down and the Operations rows, as the operator sees them;
//   - metrics.json: per icon and theme, the neighbour-pixel pairs at >= 3:1 contrast (WCAG non-text
//     contrast) in its 16 px picture: the lines a person can actually see.
// Run it on main and on a branch (CAPTURE_TAG=before / after) and compare.
//   CAPTURE_OUT=<dir> CAPTURE_TAG=after node tools/capture/icons-16px.mjs
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const tag = process.env.CAPTURE_TAG || 'after'
const out = path.resolve(process.env.CAPTURE_OUT || '.test-scratch/icons-16px', tag)
fs.mkdirSync(out, { recursive: true })
const THEMES = (process.env.CAPTURE_THEMES || 'dark,light,amber').split(',')
const SIZES = (process.env.CAPTURE_SIZES || '1680x979,1680x1050,3840x2160').split(',').map(s => s.split('x').map(Number))
const PROJECT = path.resolve('examples/01-fixture-plate/fixture-plate.camproject')
const launch = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}

/** In the page: every icon id of the family, drawn by the kit Icon's own markup and class. */
async function sheet(page, theme) {
  return page.evaluate(async ({ theme }) => {
    const { UI2_ICON_IDS, ui2IconSvg } = await import('/src/components/icons/ui2/index.ts')
    document.getElementById('icons-16px')?.remove()
    const host = document.createElement('div')
    host.id = 'icons-16px'
    host.setAttribute('data-ui2', '')
    host.setAttribute('data-ui2-theme', theme)
    host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:var(--panel);overflow:hidden'
    const COLS = 20, CELL = 20
    const grid = document.createElement('div')
    grid.style.cssText = `display:grid;grid-template-columns:repeat(${COLS},${CELL}px);grid-auto-rows:${CELL}px;position:absolute;left:0;top:0`
    for (const id of UI2_ICON_IDS) {
      const cell = document.createElement('span')
      cell.style.cssText = 'display:block;padding:2px'
      cell.innerHTML = `<span class="kit-icon" data-icon="${id}" data-glyph="true" style="display:block;width:16px;height:16px"><svg viewBox="0 0 48 48" width="100%" height="100%" fill="currentColor" aria-hidden="true">${ui2IconSvg(id)}</svg></span>`
      grid.append(cell)
    }
    host.append(grid)
    document.body.append(host)
    return { ids: [...UI2_ICON_IDS], COLS, CELL }
  }, { theme })
}

const lum = (r, g, b) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

await withViteCaptureServer({ port: Number(process.env.CAPTURE_PORT || 5203), repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...launch })
  const metrics = {}
  try {
    for (const theme of THEMES) {
      for (const [width, height] of SIZES) {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
        await page.addInitScript(t => { try { localStorage.setItem('liencam.ui2.theme', t) } catch { /* private */ } }, theme)
        await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
        await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
        await dismissMachineModal(page)
        await closeHomeWindow(page)
        await page.evaluate(async t => { await window.__camStore.getState().loadProjectFromFile(t) }, fs.readFileSync(PROJECT, 'utf8'))
        await page.getByTestId('ui2-tab-toolpath').click()
        await page.waitForTimeout(1500)
        // the 2D group's drop-down: its rows draw each tool's icon at 16 px
        await page.locator('.kit-ribbongroup', { hasText: '2D' }).getByRole('button', { name: /^2D/ }).first().click()
        await page.waitForTimeout(500)
        await page.screenshot({ path: path.join(out, `menu-${theme}-${width}x${height}.png`) })
        await page.keyboard.press('Escape')

        if (width === SIZES[0][0] && height === SIZES[0][1]) {
          const { ids, COLS, CELL } = await sheet(page, theme)
          await page.waitForTimeout(300)
          const rows = Math.ceil(ids.length / COLS)
          const raw = await page.screenshot({ clip: { x: 0, y: 0, width: COLS * CELL, height: rows * CELL } })
          // read the pixels back in the page (no image library needed here)
          const px = await page.evaluate(async b64 => {
            const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode()
            const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
            const g = c.getContext('2d'); g.drawImage(img, 0, 0)
            return { w: img.width, data: Array.from(g.getImageData(0, 0, img.width, img.height).data) }
          }, raw.toString('base64'))
          const L = (x, y) => { const i = (y * px.w + x) * 4; return lum(px.data[i], px.data[i + 1], px.data[i + 2]) }
          ids.forEach((id, k) => {
            const ox = (k % COLS) * CELL + 2, oy = Math.floor(k / COLS) * CELL + 2
            let edges = 0
            for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
              const v = L(ox + x, oy + y)
              if (x < 15 && ratio(v, L(ox + x + 1, oy + y)) >= 3) edges++
              if (y < 15 && ratio(v, L(ox + x, oy + y + 1)) >= 3) edges++
            }
            ;(metrics[id] ??= {})[theme] = edges
          })
          // the person's sheet: each icon at 1x and at 4x (square pixels), with its name
          const crops = []
          for (let k = 0; k < ids.length; k++) {
            const b = await page.screenshot({ clip: { x: (k % COLS) * CELL + 2, y: Math.floor(k / COLS) * CELL + 2, width: 16, height: 16 } })
            crops.push(b.toString('base64'))
          }
          await page.evaluate(({ ids, crops, theme }) => {
            const host = document.getElementById('icons-16px')
            host.innerHTML = `<div style="display:grid;grid-template-columns:repeat(14,1fr);gap:4px 2px;padding:8px;color:var(--tx);font:10px/1.2 var(--sans)">${ids.map((id, i) => `<div style="text-align:center"><img src="data:image/png;base64,${crops[i]}" style="width:64px;height:64px;image-rendering:pixelated"><div><img src="data:image/png;base64,${crops[i]}" style="width:16px;height:16px"></div><div style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${id}</div></div>`).join('')}</div>`
            host.style.overflow = 'visible'; host.style.position = 'absolute'; host.style.bottom = 'auto'
            host.setAttribute('data-ui2-theme', theme)
          }, { ids, crops, theme })
          const tall = await page.evaluate(() => document.getElementById('icons-16px').scrollHeight)
          await page.setViewportSize({ width: 1680, height: tall })
          await page.screenshot({ path: path.join(out, `sheet-${theme}.png`) })
        }
        await page.close()
      }
    }
  } finally { await browser.close() }
  fs.writeFileSync(path.join(out, 'metrics.json'), JSON.stringify(metrics, null, 1))
  for (const theme of THEMES) {
    const v = Object.values(metrics).map(m => m[theme]).sort((a, b) => a - b)
    console.log(`${tag} ${theme}: median ${v[v.length >> 1]} visible line pairs; ${v.filter(x => x < 12).length} of ${v.length} icons under 12`)
  }
})
