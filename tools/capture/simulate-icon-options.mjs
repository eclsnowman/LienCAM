import { fixturePath, runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 11-07 3:20 PM: "I really don't like that icon for simulation. Give me alternatives to review."
// Renders each candidate in place (operation card header button + ribbon Simulate mode button) on the real app
// and saves one crop per candidate, plus the current icon as the reference.
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { withViteCaptureServer, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const out = runEvidencePath(path.resolve(process.env.CAPTURE_OUT || '.test-scratch/src/tests/evidence/simulate-icon-options'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
// 48x48 viewBox like the icon family; currentColor-free so they read in both themes via the family's tokens
const C = {
  'A-flat-play': '<path d="M15 9.5 L39 24 L15 38.5 Z" fill="var(--ic-acc-fill2, #3b82f6)" stroke="var(--ic-acc-line, #1d4ed8)" stroke-width="2" stroke-linejoin="round"/>',
  'B-play-in-circle': '<circle cx="24" cy="24" r="17" fill="none" stroke="var(--ic-acc-fill2, #3b82f6)" stroke-width="3"/><path d="M20 15.5 L33 24 L20 32.5 Z" fill="var(--ic-acc-fill2, #3b82f6)"/>',
  'C-part-path-play': null, // the family's existing "simulate" icon (part block + toolpath + play badge)
  'D-cutter-path': '<path d="M8 36 C14 20, 22 36, 28 22 S38 14, 40 12" fill="none" stroke="var(--ic-acc-fill2, #3b82f6)" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 5"/><rect x="34" y="4" width="8" height="12" rx="2" fill="var(--ic-side, #94a3b8)" stroke="var(--ic-line, #334155)" stroke-width="1.5"/><path d="M36 16 h4 v6 l-2 2 l-2 -2 z" fill="var(--ic-front, #cbd5e1)" stroke="var(--ic-line, #334155)" stroke-width="1.5" stroke-linejoin="round"/>',
  'E-play-on-stock': '<path d="M6 34 L24 42 L42 34 L24 26 Z" fill="var(--ic-top, #64748b)" stroke="var(--ic-line, #334155)" stroke-width="1.5" stroke-linejoin="round"/><path d="M18 8 L36 19 L18 30 Z" fill="var(--ic-acc-fill2, #3b82f6)" stroke="var(--ic-acc-line, #1d4ed8)" stroke-width="2" stroke-linejoin="round"/>',
}
await withViteCaptureServer({ port: 5192, repoRoot: process.cwd(), timeoutMs: 300000 }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 })
    await page.addInitScript(() => { try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch { /* private */ } })
    await page.goto(new URL('?newui=1', baseUrl).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
    await dismissMachineModal(page)
    await page.evaluate(async t => { await window.__camStore.getState().loadProjectFromFile(t) }, fs.readFileSync(fixturePath('examples/01-fixture-plate/fixture-plate.camproject'), 'utf8'))
    await page.getByTestId('ui2-tab-toolpath').click()
    await page.evaluate(() => { const s = window.__camStore.getState(); const st = s.project.setups[0]; s.setActiveSetup(st.id); s.setActiveOperation(st.operations.find(o => o.type === 'contour_2d')?.id ?? st.operations[0].id) })
    await page.getByTestId('operation-card-play').waitFor({ timeout: 60000 })
    await page.waitForTimeout(1500)
    const simulateSvg = await page.evaluate(async () => (await import('/src/components/icons/ui2/index.ts')).ui2IconSvg('simulate'))
    const shots = async name => {
      const hdr = await page.getByTestId('operation-card-play').boundingBox()
      const mode = await page.getByTestId('sim-mode-simulate').boundingBox()
      await page.screenshot({ path: runEvidencePath(path.join(out, `${name}-card.png`)), clip: { x: hdr.x - 330, y: hdr.y - 12, width: 420, height: hdr.height + 24 }, timeout: 120000 })
      await page.screenshot({ path: runEvidencePath(path.join(out, `${name}-ribbon.png`)), clip: { x: mode.x - 110, y: mode.y - 12, width: mode.width + 140, height: mode.height + 24 }, timeout: 120000 })
    }
    await shots('0-current')
    for (const [name, svg] of Object.entries(C)) {
      const inner = svg ?? simulateSvg
      await page.evaluate(html => {
        for (const id of ['operation-card-play', 'sim-mode-simulate']) {
          const el = document.querySelector(`[data-testid="${id}"] .kit-icon svg`)
          if (el) { el.setAttribute('viewBox', '0 0 48 48'); el.innerHTML = html }
        }
      }, inner)
      await page.waitForTimeout(200)
      await shots(name)
    }
    console.log('OPTIONS CAPTURED', fs.readdirSync(fixturePath(out)).length)
  } finally { await browser.close() }
})
