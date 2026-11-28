// Fit Setup and Toolpath cards (owner 11-18, plan first): real-app captures of the cards the
// workspace captures do not reach, for the owner's card. Run once on main and once on the branch:
//   node tools/capture/cards-no-scroll.mjs shoot <outDir> [WxH]        (default 1680x979, DPR 1)
//   node tools/capture/cards-no-scroll.mjs compare <mainDir> <branchDir> <outDir>
// shoot: soft jaws' Setup card and Bore card as they open (the tallest of each on main), and the toe
// clamps' Contour card with Heights opened (the tallest section of the card on the branch). Each
// shot records the card body's overflow in facts.json. The Chromium binary comes from PW_CHROMIUM
// (e.g. /opt/pw-browsers/chromium) when the Playwright cache does not have it.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { CHROMIUM_CAPTURE_ARGS, dismissMachineModal } from './lib/harness.mjs'
import { enterTab, openKit, waitForShell, waitForToolpaths } from './lib/newui.mjs'
import { withViteCaptureServer } from './lib/provenance.mjs'

const [cmd, ...rest] = process.argv.slice(2)
const launch = () => chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) })

/** The card body's overflow and which sections are open. Runs in the page. */
function cardFacts(card) {
  const root = card === 'setup'
    ? document.querySelector('[data-testid="setup-card"] .kit-card-body')
    : [...document.querySelectorAll('.kit-card-body')].find(b => b.getClientRects().length > 0 && b.querySelector('.opschema-form'))
  if (!root) return { missing: true }
  const sections = [...root.querySelectorAll('.kit-section')].filter(s => !s.parentElement.closest('.kit-section'))
  return { over: root.scrollHeight - root.clientHeight, open: sections.filter(s => s.dataset.open === 'true').map(s => s.dataset.testid) }
}

async function shoot(out, size = '1680x979') {
  mkdirSync(out, { recursive: true })
  const [width, height] = size.split('x').map(Number)
  const facts = []
  await withViteCaptureServer({ port: 5233, timeoutMs: 180_000 }, async ({ baseUrl }) => {
    const browser = await launch()
    try {
      const open = async project => {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
        await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
        await page.waitForFunction(() => Boolean(window.__camStore), null, { timeout: 180_000 })
        await waitForShell(page)
        await dismissMachineModal(page)
        await page.evaluate(async () => { const { useUiPrefs } = await import('/src/store/uiPrefs.ts'); useUiPrefs.getState().setUiColorMode('dark') })
        await openKit(page, path.resolve(project))
        await enterTab(page, 'toolpath')
        await waitForToolpaths(page)
        return page
      }
      const shot = async (page, name, card) => {
        await page.mouse.move(1, 1)
        await page.waitForTimeout(1200)
        await page.screenshot({ path: path.join(out, `${name}-${size}.png`), animations: 'disabled' })
        const f = await page.evaluate(cardFacts, card)
        facts.push({ name, size, ...f })
        console.log(`${name}-${size}: card body ${f.over > 0 ? `scrolls by ${f.over} px` : 'fits'}, open: ${(f.open ?? []).join(', ')}`)
      }
      const pickOp = (page, name) => page.locator('[role="treeitem"]').filter({ hasText: name }).first().click()
      const jaws = await open('examples/03-soft-jaws/soft-jaws.camproject')
      await pickOp(jaws, 'Bore 4')
      await shot(jaws, 'soft-jaws-bore', 'operation')
      await enterTab(jaws, 'setup')
      await shot(jaws, 'soft-jaws-setup', 'setup')
      await jaws.close()
      const toe = await open('examples/02-toe-clamps/toe-clamps.camproject')
      await pickOp(toe, 'Clamp profiles')
      const heights = toe.getByTestId('opschema-group-heights')
      if (await heights.getAttribute('data-open') !== 'true') await heights.locator(':scope > .kit-section-header').click()
      await shot(toe, 'toe-clamps-contour-heights', 'operation')
      await toe.close()
    } finally { await browser.close() }
  })
  writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n')
}

/** main | branch side by side, one picture per shot, with each side's overflow in its caption. */
async function compare(mainDir, branchDir, out) {
  mkdirSync(out, { recursive: true })
  const facts = dir => JSON.parse(readFileSync(path.join(dir, 'facts.json'), 'utf8'))
  const [fm, fb] = [facts(mainDir), facts(branchDir)]
  const word = f => (f?.over > 0 ? `scrolls by ${f.over} px` : 'fits, no scroll')
  const browser = await launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    for (const file of readdirSync(branchDir).filter(f => f.endsWith('.png'))) {
      const key = file.replace(/\.png$/, '')
      const m = fm.find(f => `${f.name}-${f.size}` === key), b = fb.find(f => `${f.name}-${f.size}` === key)
      const src = dir => `data:image/png;base64,${readFileSync(path.join(dir, file)).toString('base64')}`
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>
        body{margin:0;background:#111;color:#eee;font:16px system-ui,sans-serif}.row{display:flex;gap:12px;padding:12px}
        figure{margin:0;flex:1}figcaption{padding:4px 0 8px;font-weight:600}img{width:100%;display:block;outline:1px solid #444}
        h1{font-size:18px;margin:12px 12px 0}</style><h1>${key}</h1><div class="row">
        <figure><figcaption>main: ${word(m)}</figcaption><img src="${src(mainDir)}"></figure>
        <figure><figcaption>this branch: ${word(b)}</figcaption><img src="${src(branchDir)}"></figure></div>`)
      await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0))
      await page.locator('body').screenshot({ path: path.join(out, `compare-${file}`) })
    }
  } finally { await browser.close() }
}

if (cmd === 'shoot') await shoot(path.resolve(rest[0] ?? 'tools/capture/out/cards-no-scroll'), rest[1])
else if (cmd === 'compare') await compare(...rest.slice(0, 3).map(p => path.resolve(p)))
else throw new Error('usage: cards-no-scroll.mjs shoot <outDir> [WxH] | compare <mainDir> <branchDir> <outDir>')
