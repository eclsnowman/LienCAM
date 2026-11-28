import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 2026-11-10: real New UI selection exits, including drag protection.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS, captureProvenancedScreenshot, persistCaptureProvenance } from './lib/harness.mjs'
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/esc-deselect'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
await withViteCaptureServer({ port: 5199, repoRoot: process.cwd(), timeoutMs: 180000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1, colorScheme: 'dark' })
    await page.addInitScript(() => localStorage.setItem('liencam.ui2.theme', 'dark'))
    await page.goto(`${baseUrl}?newui=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore && !!window.__cncViewport, null, { timeout: 120000 })
    await dismissMachineModal(page); await closeHomeWindow(page)
    await page.evaluate(() => {
      const s = window.__camStore.getState()
      s.newProject()
      const now = window.__camStore.getState()
      const setup = { id: 'esc-setup', name: 'Setup 1', notes: '', operations: [],
        stock: { type: 'rectangular', width: 120, height: 80, depth: 12, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
        wcs: { id: 'esc-wcs', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, stockId: 'esc-stock' } }
      const stock = { id: 'esc-stock', name: 'Plate stock', mode: 'explicit', position: { x: -60, y: -40, z: -12 },
        bounds: { min: { x: -60, y: -40, z: -12 }, max: { x: 60, y: 40, z: 0 }, size: { x: 120, y: 80, z: 12 }, center: { x: 0, y: 0, z: -6 } } }
      window.__camStore.setState({ workspace: 'cam', activeModal: null,
        project: { ...now.project, name: 'Selection exit proof', setups: [setup], stocks: [stock], activeSetupId: setup.id, activeOperationId: null },
        viewer: { ...now.viewer, mode: 'setup', setupSelectionDismissed: false } })
    })
    await closeHomeWindow(page)
    await page.getByTestId('setup-chip-esc-setup').click()
    await page.getByTestId('setup-card').waitFor()
    await page.evaluate(() => window.__cncViewport.fitAll())
    const shots = {}, facts = []
    async function snapshot(name, selected) {
      const fact = await page.evaluate(name => {
        const s = window.__camStore.getState(), setup = s.project.setups.find(x => x.id === s.project.activeSetupId)
        const panel = !!document.querySelector('[data-testid="setup-card"]')
        const chip = document.querySelector('[data-testid="setup-chip-esc-setup"]')
        const selected = chip?.getAttribute('aria-pressed') === 'true'
        const fact = { stage: name, setup: setup?.name, selected, panelOpen: panel, activeSetupId: setup?.id, width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio }
        let el = document.getElementById('esc-evidence-facts')
        if (!el) { el = document.createElement('div'); el.id = 'esc-evidence-facts'; Object.assign(el.style, { position: 'fixed', left: '510px', top: '182px', zIndex: '10000', padding: '10px 16px', color: '#f1f5f9', background: '#17212e', border: '1px solid #75849a', borderRadius: '5px', font: '14px system-ui', pointerEvents: 'none' }); document.body.appendChild(el) }
        el.textContent = `${name} | ${setup?.name} | Selected: ${selected ? 'yes' : 'no'} | Properties: ${panel ? 'open' : 'closed'} | Context: ${setup?.name}`
        return fact
      }, name)
      assert.equal(fact.selected, selected); assert.equal(fact.panelOpen, selected)
      facts.push(fact)
      shots[name] = await captureProvenancedScreenshot({ page, outputPath: path.join(out, `${name}.png`), provenance: async () => fact.width === 1680 && fact.height === 979 && fact.deviceScaleFactor === 1 })
    }
    await snapshot('01-setup-selected', true)
    // A real pointer gesture must keep the setup selected, even when it returns to the press point.
    const canvas = page.locator('[data-testid="ui2-view"] canvas').first()
    const box = await canvas.boundingBox(); assert.ok(box)
    const x = Math.round(box.x + box.width * 0.20), y = Math.round(box.y + box.height * 0.70)
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 80, y + 30, { steps: 5 }); await page.mouse.move(x, y, { steps: 5 }); await page.mouse.up()
    assert.equal(await page.getByTestId('setup-chip-esc-setup').getAttribute('aria-pressed'), 'true')
    await page.keyboard.press('Escape')
    await page.getByTestId('setup-card').waitFor({ state: 'detached' })
    await snapshot('02-after-escape', false)
    await page.getByTestId('setup-chip-esc-setup').click()
    await page.getByTestId('setup-card').waitFor()
    // Locate a proven empty point through the production ray picker before clicking it.
    const empty = await page.evaluate(() => {
      const view = document.querySelector('[data-testid="ui2-view"] canvas').getBoundingClientRect()
      for (const [fx, fy] of [[0.45, 0.3], [0.55, 0.75], [0.4, 0.75]]) {
        const p = { x: Math.round(view.left + view.width * fx), y: Math.round(view.top + view.height * fy) }
        if (document.elementFromPoint(p.x, p.y)?.tagName === 'CANVAS' && window.__cncViewport.pickAtClientPosition(p.x, p.y).kind === null) return p
      }
      return null
    })
    assert.ok(empty, 'a production ray-pick miss is available')
    await page.mouse.click(empty.x, empty.y)
    await page.getByTestId('setup-card').waitFor({ state: 'detached' })
    await snapshot('03-after-empty-click', false)
    // First Escape leaves the field; a second Escape dismisses the card.
    await page.getByTestId('setup-chip-esc-setup').click()
    const name = page.getByTestId('setup-card-name').locator('input')
    await name.fill('Setup 1'); await name.press('Escape')
    assert.equal(await name.evaluate(el => document.activeElement === el), false)
    assert.equal(await page.getByTestId('setup-card').isVisible(), true)
    await page.keyboard.press('Escape')
    assert.equal(await page.getByTestId('setup-card').count(), 0)
    fs.writeFileSync(runEvidencePath(path.join(out, 'facts.json')), JSON.stringify({ viewport: '1680x979', deviceScaleFactor: 1, theme: 'dark', dragPreservedSelection: true, fieldThenSelectionEscape: true, emptyPoint: empty, facts }, null, 2) + '\n')
    persistCaptureProvenance({ provenancePath: path.join(out, 'provenance.json'), shots })
  } finally { await browser.close() }
})
