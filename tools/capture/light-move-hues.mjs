// P4-42: the light theme's toolpath move colours in the real app, 1680x979 DPR 1, Toolpath tab, 01 Fixture plate.
// Usage: node tools/capture/light-move-hues.mjs <outDir> <tag>   (run once on the old colours, once on the new)
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = path.resolve(process.argv[2] || 'reviews/p4-42-light-hues')
const tag = process.argv[3] || 'after'
fs.mkdirSync(out, { recursive: true })
await withViteCaptureServer({ port: 5196, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.CAPTURE_CHROMIUM ? { executablePath: process.env.CAPTURE_CHROMIUM } : {}) })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    page.setDefaultTimeout(120000)
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'light'))
    await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 180000 })
    await dismissMachineModal(page)
    await closeHomeWindow(page)
    await page.evaluate(async text => { await window.__camStore.getState().loadProjectFromFile(text) }, fs.readFileSync('examples/01-fixture-plate/fixture-plate.camproject', 'utf8'))
    await page.getByTestId('ui2-view').waitFor({ timeout: 180000 })
    await page.waitForTimeout(3000)
    await page.getByTestId('ui2-tab-toolpath').click()
    await page.getByTestId('sim-mode-toolpaths').click()
    await page.mouse.move(5, 500)
    await page.waitForTimeout(3000)
    const colours = await page.evaluate(() => Object.fromEntries(['--hue-lead-in', '--hue-plunge', '--hue-stepover', '--hue-wall-follow', '--hue-fast-traverse', '--hue-cut', '--hue-finish']
      .map(k => [k, getComputedStyle(document.documentElement).getPropertyValue(k).trim()])))
    await page.screenshot({ path: path.join(out, `${tag}-toolpath-1680x979.png`) })
    // Contour 4 alone (its lead-ins, plunges and links), zoomed on one corner, then the move colours as swatches.
    await page.getByText('Contour 4', { exact: true }).first().click()
    await page.waitForTimeout(1500)
    await page.evaluate(() => { const v = window.__cncViewport; v?.setCameraView?.('iso'); v?.fitToolpathPreservingView?.() })
    await page.mouse.move(5, 500)
    await page.waitForTimeout(2000)
    const canvas = await page.locator('.ui2-cam[data-active="true"] canvas').first().boundingBox()
    await page.mouse.move(canvas.x + canvas.width * 0.42, canvas.y + canvas.height * 0.55)
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -240); await page.waitForTimeout(150) }
    await page.mouse.move(5, 500)
    await page.waitForTimeout(2000)
    await page.screenshot({ path: path.join(out, `${tag}-contour-zoom-1680x979.png`) })
    await page.evaluate(names => {
      const box = document.createElement('div')
      box.id = 'p442-swatches'
      box.style.cssText = 'position:fixed;left:290px;top:330px;border:1px solid #999;border-radius:8px;z-index:99999;padding:24px;background:var(--vp-canvas, #eef1f4);display:grid;grid-template-columns:repeat(7,150px);gap:12px;font:14px sans-serif;color:#222'
      for (const [k, label] of names) {
        const cell = document.createElement('div')
        cell.innerHTML = `<div style="height:60px;border-radius:6px;background:var(${k})"></div><svg width="150" height="30"><line x1="4" y1="15" x2="146" y2="15" stroke="var(${k})" stroke-width="3"/></svg><div>${label}<br>${getComputedStyle(document.documentElement).getPropertyValue(k).trim()}</div>`
        box.appendChild(cell)
      }
      document.body.appendChild(box)
    }, [['--hue-lead-in', 'Lead in/out'], ['--hue-plunge', 'Plunge'], ['--hue-fast-traverse', 'Links'], ['--hue-stepover', 'Stepover'], ['--hue-wall-follow', 'Wall follow'], ['--hue-cut', 'Cut'], ['--hue-finish', 'Finish']])
    await page.screenshot({ path: path.join(out, `${tag}-swatches-1680x979.png`) })
    fs.writeFileSync(path.join(out, `${tag}-colours.json`), JSON.stringify(colours, null, 2) + '\n')
    console.log(tag, JSON.stringify(colours))
  } finally { await browser.close() }
})
