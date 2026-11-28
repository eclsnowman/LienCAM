import { runEvidencePath } from '../lib/evidence-paths.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runCaptureHarness } from './lib/harness.mjs'

// Owner 2026-11-08 ~4:40 PM CT: "Each bed gets its own collapsible area in the tree."
const outDir = runEvidencePath(resolve('.test-scratch/src/tests/evidence/bed-tree/round2'))
const result = await runCaptureHarness({ port: 5197, outDir, viewport: { width: 1920, height: 1080 } }, async ({ page, capture }) => {
  page.setDefaultTimeout(60_000)
  const machines = await page.evaluate(async json => {
    const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
    const { EXAMPLE_MACHINES, createExampleMachine } = await import('/src/lib/machine/exampleMachines.ts')
    const first = createLienCncMachine()
    const second = createExampleMachine(EXAMPLE_MACHINES.find(m => m.specs.controller === 'linuxcnc'))
    second.name = 'LinuxCNC Test'
    const s = window.__camStore.getState()
    s.addMachineToLibrary(first); s.addMachineToLibrary(second)
    await s.loadProjectFromFile(json)
    window.__camStore.getState().setProjectMachine(first)
    window.__camStore.setState({ machineChoiceRequired: false })
    return [first, second].map(m => ({ id: m.id, name: m.name }))
  }, readFileSync('examples/03-soft-jaws/soft-jaws.camproject', 'utf8'))
  await page.getByTestId('ui2-tab-setup').click()
  await page.getByRole('button', { name: 'New bed', exact: true }).first().click()
  await page.getByTestId(`new-bed-machine-${machines[1].id}`).click()
  const bed2 = page.getByTestId('browser-node-bed:bed-2')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    bed2.getByTestId('parts-import').click(),
  ])
  await chooser.setFiles('examples/03-soft-jaws/mounting-jaw-1.svg')
  await page.waitForFunction(() => window.__camStore.getState().project.geometry.some(g => !g.workholding))
  await page.getByTestId('browser-row-bed:bed-1').click()
  const firstPart = page.getByTestId('browser-section-parts:bed-1').locator('[data-testid^="browser-row-part:"]').first()
  await firstPart.waitFor()
  assert.equal(await page.locator('.ui2-bed-switcher, .ui2-bed-tab').count(), 0)
  const facts = []
  const state = () => page.evaluate(() => {
    const s = window.__camStore.getState()
    return { bed: s.project.activeBedId, machine: s.project.machine.name, setups: s.project.setups.length,
      parts: s.project.geometry.filter(g => !g.workholding).map(g => g.name),
      drawnPartIds: [...(window.__cncViewport?.partGroups?.keys() ?? [])] }
  })
  const toggle = id => page.getByTestId(`browser-row-bed:${id}`).locator('.kit-browserrow-chevron').click()
  for (const width of [1920, 3840]) {
    await page.setViewportSize({ width, height: width === 1920 ? 1080 : 2160 })
    await page.mouse.move(width - 40, 100)
    await page.waitForTimeout(1500)
    for (const phase of ['both-expanded', 'bed1-collapsed', 'bed2-collapsed']) {
      if (phase === 'bed1-collapsed') await toggle('bed-1')
      if (phase === 'bed2-collapsed') { await toggle('bed-1'); await toggle('bed-2') }
      const expected = phase !== 'bed1-collapsed'
      assert.equal(await page.getByTestId('browser-section-parts:bed-1').count() > 0, expected)
      assert.equal(await page.getByTestId('browser-section-parts:bed-2').count() > 0, phase !== 'bed2-collapsed')
      assert.equal((await state()).bed, 'bed-1', 'collapse does not switch workspace')
      await page.mouse.move(width - 40, 100)
      await page.waitForTimeout(500)
      await capture(`${width}-${phase}.png`, { provenance: async live => {
        const facts = await live.evaluate(() => ({ bed: window.__camStore.getState().project.activeBedId,
          roots: [...document.querySelectorAll('[data-testid^="browser-row-bed:"]')].map(n => n.textContent),
          first: !!document.querySelector('[data-testid="browser-section-parts:bed-1"]'),
          second: !!document.querySelector('[data-testid="browser-section-parts:bed-2"]') }))
        return facts.bed === 'bed-1' && facts.roots.length === 2
          && facts.first === (phase !== 'bed1-collapsed') && facts.second === (phase !== 'bed2-collapsed')
      } })
      facts.push({ width, phase, ...await state() })
    }
    await toggle('bed-2')
  }
  // Selecting an inactive part restores its own machine and scene; Toolpath and Control follow.
  await page.getByTestId('browser-section-parts:bed-2').locator('[data-testid^="browser-row-part:"]').first().click()
  assert.equal((await state()).machine, 'LinuxCNC Test')
  assert.equal((await state()).parts.length, 1)
  for (const tab of ['toolpath', 'control']) {
    await page.getByTestId(`ui2-tab-${tab}`).click()
    assert.equal((await state()).machine, 'LinuxCNC Test')
  }
  await page.getByTestId('ui2-tab-setup').click()
  await firstPart.click()
  assert.equal((await state()).machine, machines[0].name)
  return { example: '03 Soft jaws', secondBedPart: 'mounting-jaw-1.svg', facts }
})
console.log(JSON.stringify({ resultPath: result.resultPath, screenshots: Object.keys(result.shots) }))
