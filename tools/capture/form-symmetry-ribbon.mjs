import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Form ribbon Symmetry placement (owner 11-14): the Form mode ribbon at 1680x979 and 3840 wide, DPR 1.
// Usage: node tools/capture/form-symmetry-ribbon.mjs --before|--after
import path from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

const phase = process.argv.includes("--before") ? "before" : process.argv.includes("--grouped") ? "grouped" : "after"
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/form-symmetry-ribbon'))
const result = await runCaptureHarness({
  port: 5197, outDir: out, resultName: `${phase}.json`, viewport: { width: 1680, height: 979 }, timeoutMs: 300000,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(60000)
  await page.evaluate(async () => {
    const s = window.__camStore.getState()
    const id = s.addModelItem()
    await s.openModelItem(id)
  })
  await page.waitForFunction(() => !!window.__solidsWorkbenchHooks?.client)
  const enter = page.getByTestId('ui2-ribbon-form')
  if (await enter.isVisible()) await enter.click()
  else {
    await page.getByTestId('ui2-group-modes').click()
    await page.getByRole('menuitem', { name: /Form/ }).first().click()
  }
  await page.waitForFunction(() => window.__formStore?.getState().active === true)
  await page.mouse.move(840, 600)
  await page.waitForTimeout(1500)
  // the band's used width (its left edge to the last group's right edge) and the empty pixels after it
  const room = () => page.evaluate(() => {
    const band = document.querySelector('.ui2-band')
    const groups = [...band.querySelectorAll('.kit-ribbongroup')]
    const left = band.getBoundingClientRect().left
    const used = Math.round(Math.max(...groups.map(g => g.getBoundingClientRect().right)) - left)
    const width = Math.round(band.getBoundingClientRect().width)
    return { band: width, used, empty: width - used }
  })
  const facts = async () => ({ room: await room(), groups: await groupFacts() })
  const groupFacts = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="ui2-ribbon"] .kit-ribbongroup')].map(g => ({
    id: g.getAttribute('data-testid'), folded: g.hasAttribute('data-folded'),
    buttons: [...g.querySelectorAll('[data-testid^="ui2-ribbon-"], [data-testid^="ui2-stack-"]')].map(b => b.getAttribute('data-testid').replace(/^ui2-(ribbon|stack)-/, '')),
  })))
  const at1680 = await facts()
  await capture(`${phase}-1680x979.png`, { provenance: async () => page.evaluate(() => window.__formStore?.getState().active === true) })
  if (phase === 'grouped') {
    for (const [id, testId] of [['shape', 'ui2-group-fold-form-shape'], ['build', 'ui2-group-fold-form-build'],
      ['symmetry', 'ui2-group-fold-form-symmetry'], ['edges', 'ui2-stack-form-topology-edges']]) {
      await page.getByTestId(testId).click()
      await page.getByTestId(`${testId}-menu`).waitFor()
      await capture(`${phase}-${id}-menu-1680x979.png`, { provenance: async () => page.evaluate(() => window.__formStore?.getState().active === true) })
      await page.keyboard.press('Escape')
      await page.waitForTimeout(400)
    }
  }
  await page.setViewportSize({ width: 3840, height: 979 })
  await page.waitForTimeout(1500)
  const at3840 = await facts()
  await capture(`${phase}-3840x979.png`, { provenance: async () => true })
  return { at1680, at3840 }
})
console.log(JSON.stringify(result, null, 1))
