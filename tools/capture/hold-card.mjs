import { fixturePath, runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 2026-11-10, card #763: compact holds with every operator button clear.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { CHROMIUM_CAPTURE_ARGS, closeHomeWindow, dismissMachineModal, withViteCaptureServer } from './lib/harness.mjs'

const phase = process.argv[2]
assert.ok(['before', 'after'].includes(phase), 'Usage: node tools/capture/hold-card.mjs before|after')
const root = path.resolve(process.env.HOLD_CARD_REPO_ROOT || '.')
const round2 = process.env.HOLD_CARD_ROUND === '2'
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/hold-card', round2 ? 'round2' : ''))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const factsPath = path.join(out, 'facts.json')
const facts = fs.existsSync(factsPath) ? JSON.parse(fs.readFileSync(fixturePath(factsPath), 'utf8')) : {
  fixture: 'Connected simulator, loaded hold-card.nc, T2/manual 12000 RPM CW and Park 1 session snapshots (controlHoldCardCube fixture). Requested card-shots-1680/tool-change directory is absent from this checkout.',
  program: 'G21 G90\nT1 M6\nG1 X2 F6000\nT2 M6\nG1 X4 F6000\nM30\n',
}
await withViteCaptureServer({ port: Number(process.env.HOLD_CARD_PORT || 5168), repoRoot: root }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    await page.goto(`${baseUrl}?newui=1`)
    await page.waitForFunction(() => !!window.__camStore)
    await dismissMachineModal(page)
    await closeHomeWindow(page)
    await page.evaluate(async () => {
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
    })
    await page.getByTestId('ui2-tab-control').click()
    await page.getByTestId('control-kind-select').selectOption('simulator')
    await page.getByTestId('control-connect').click()
    await page.getByTestId('control-disconnect').waitFor()
    await page.getByTestId('control-file-input').setInputFiles({ name: 'hold-card.nc', mimeType: 'text/plain', buffer: Buffer.from(facts.program) })
    await page.getByTestId('control-runfrom-plan').waitFor()
    const viewport = await page.evaluate(() => ({ innerWidth, innerHeight, devicePixelRatio }))
    assert.deepEqual(viewport, { innerWidth: 1680, innerHeight: 979, devicePixelRatio: 1 })
    facts[phase] = {
      source: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
      dirtyFiles: execFileSync('git', ['diff', '--name-only'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean),
      sourceFiles: Object.fromEntries([
        'src/components/machine/ProgramPanel.tsx', 'src/components/machine/ProgramPreview.tsx',
        'src/ui2/control/control.css', 'src/ui2/control/controlFloating.css',
        'src/lib/machine/machineSession.ts', 'src/lib/machine/holdCardText.ts',
        'src/i18n/locales/en/control-screens-not-probing.ts',
      ].filter(file => fs.existsSync(path.join(root, file))).map(file => [file, createHash('sha256').update(fs.readFileSync(fixturePath(path.join(root, file)))).digest('hex')])),
      viewport, holds: {},
    }
    for (const mode of ['toolChange', 'clampPause']) {
      await page.evaluate(async ({ mode, phase, round2 }) => {
        const { useMachineControl } = await import('/src/store/machineControlStore.ts')
        let message = mode === 'toolChange'
          ? 'Insert T2 and snug it; then press Continue: the tool is measured at the tool setter (right here if this machine has none) and the program resumes. Start the spindle at the machine at 12000 RPM CW before cutting.'
          : 'Parked at "Park 1". Screw down the material without moving its zero, then press Continue to run the rest.'
        if (round2 || phase === 'after') {
          const { toolChangeHoldText, clampHoldText } = await import('/src/lib/machine/holdCardText.ts')
          message = mode === 'toolChange' ? toolChangeHoldText(2, false, true, { rpm: 12000, direction: 'cw' }) : clampHoldText('Park 1')
        }
        useMachineControl.setState(s => ({ job: { ...s.job, phase: 'paused' } }))
        useMachineControl.getState().setToolChange({ mode, step: 'awaiting-swap', tool: mode === 'toolChange' ? 2 : null, resumeLine: 5, warnings: [], message })
      }, { mode, phase, round2 })
      const card = page.getByTestId('control-toolchange-card')
      await card.waitFor()
      await card.evaluate(el => { el.style.removeProperty('outline'); el.style.removeProperty('outline-offset') })
      await page.waitForTimeout(600)
      const geometry = await page.evaluate(() => {
        const card = document.querySelector('[data-testid="control-toolchange-card"]')
        const bounds = el => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height } }
        const visible = el => { const b = el.getBoundingClientRect(); const s = getComputedStyle(el); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
        const c = bounds(card)
        const overlaps = b => c.x < b.x + b.width && c.x + c.width > b.x && c.y < b.y + b.height && c.y + c.height > b.y
        const controls = [...document.querySelectorAll('[data-ui2] button, [data-ui2] [role="button"], [data-ui2] select')]
          .filter(el => !card.contains(el) && visible(el)).map(el => ({ id: el.getAttribute('data-testid'), label: el.getAttribute('aria-label') || el.textContent?.trim(), box: bounds(el), overlaps: overlaps(bounds(el)) }))
        const cube = document.querySelector('[data-testid="control-preview-cube"]')
        const style = getComputedStyle(card)
        const textWidths = [...card.querySelectorAll('[data-testid="control-tc-message"], .control-tc-title, .control-tc-warning')].flatMap(el => {
          const range = document.createRange(); range.selectNodeContents(el)
          return [...range.getClientRects()].map(b => b.width)
        })
        const header = card.querySelector('.control-tc-header')
        const headerWidth = [...header.children].reduce((sum, el) => sum + bounds(el).width, 0) + (header.children.length - 1) * parseFloat(getComputedStyle(header).gap)
        const contentWidth = Math.max(...textWidths, headerWidth, bounds(card.querySelector('.control-tc-actions')).width)
        const horizontalPaddingAndBorder = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, key) => sum + parseFloat(style[key]), 0)
        return { contentWidth, horizontalPaddingAndBorder, card: c, text: card.textContent, controls, overlaps: controls.filter(c => c.overlaps), cube: { visible: visible(cube), box: bounds(cube), overlaps: visible(cube) && overlaps(bounds(cube)) } }
      })
      facts[phase].holds[mode] = geometry
      fs.writeFileSync(runEvidencePath(factsPath), JSON.stringify(facts, null, 2) + '\n')
      await page.screenshot({ path: runEvidencePath(path.join(out, `${phase}-${mode}.png`)) })
      // Outlined source image for the side-by-side and 2x crop, kept separately.
      await card.evaluate(el => { el.style.outline = '3px solid #ff4db8'; el.style.outlineOffset = '2px' })
      await page.screenshot({ path: runEvidencePath(path.join(out, `${phase}-${mode}-outlined.png`)) })
      if (phase === 'after') {
        if (round2) assert.ok(Math.abs(geometry.card.width - geometry.contentWidth - geometry.horizontalPaddingAndBorder) < 1, `${mode}: width must fit its longest line or button row plus padding`)
        assert.equal(geometry.overlaps.length, 0, `${mode}: card overlaps an operator button`)
        assert.equal(geometry.cube.visible, true, `${mode}: cube must remain visible`)
        assert.equal(geometry.cube.overlaps, false, `${mode}: cube must be clear`)
        await page.getByTestId('control-tc-continue').click({ trial: true })
        await page.getByTestId('control-tc-cancel').click({ trial: true })
      }
    }
  } finally { await browser.close() }
})
console.log(`${phase}: captured both holds at 1680/979/1`)
