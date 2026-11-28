// Live replacements for the archived WO-3103, WO-2755 and WO-3463 Help routes.
// Candidates only: existing published pixels and their capture records stay intact.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { runCaptureHarness } from '../lib/harness.mjs'
import { check, enterTab, showOperation } from '../lib/newui.mjs'

const slot = process.argv[2]
const slots = ['heights-tab', 'resolved-heights', 'planes-viewport', 'probing-outside-corner', 'workspace']
assert.ok(slots.includes(slot), `Usage: node tools/capture/help/reference-images.mjs ${slots.join('|')}`)
const heights = slots.slice(0, 3).includes(slot)
const outDir = path.resolve('.test-scratch/help-reference-images', slot)
// A startup/scene failure must not leave an earlier candidate looking current.
const png = path.join(outDir, `${slot}.png`)
const candidate = path.join(outDir, `${slot}.${slot === 'workspace' ? 'png' : 'webp'}`)
for (const file of [png, candidate, path.join(outDir, 'capture-result.json')]) rmSync(file, { force: true })
const result = await runCaptureHarness({
  port: Number(process.env.CAPTURE_PORT || 5269), outDir,
  viewport: { width: 1920, height: 1080 },
  projectFile: heights ? path.resolve('examples/01-fixture-plate/fixture-plate.camproject') : undefined,
}, async ({ page, capture }) => {
  page.setDefaultTimeout(30_000)
  await page.getByTestId('ui2-shell').waitFor()
  await page.evaluate(() => document.fonts.ready)
  let target = page
  let stateIsReady = async () => await page.getByTestId('ui2-shell').isVisible()
  if (heights) {
    await enterTab(page, 'toolpath')
    const operation = await page.evaluate(() => {
      const s = window.__camStore.getState()
      const setup = s.project.setups.find(st => st.operations.some(op => op.name === 'Drill 2'))
      const op = setup?.operations.find(op => op.name === 'Drill 2')
      if (!op) throw new Error('Fixture plate Drill 2 operation missing')
      return { id: op.id, setupId: setup.id }
    })
    await page.getByTestId(`ui2-op-${operation.id}`).click()
    {
      // Generate through the same row action the operator uses, then qualify
      // the selected operation's actual resolved values before taking pixels.
      await page.getByTestId(`ui2-op-menu-${operation.id}`).click()
      await page.getByTestId(`ui2-op-generate-${operation.id}`).click()
      await page.waitForFunction(({ setupId, id }) => {
        const op = window.__camStore.getState().project.setups.find(st => st.id === setupId)?.operations.find(op => op.id === id)
        if (op?.status === 'error') throw new Error(op.error || 'Drill generation failed')
        return op?.status === 'ready' && op.toolpathMoves?.length > 0 && !!op.resolvedHeights
      }, operation, { timeout: 120_000 })
      const section = await showOperation(page, operation, 'heights')
      if (slot === 'heights-tab' || slot === 'resolved-heights') {
        target = section
        await page.getByTestId('operation-card-height-figure').waitFor()
        if (slot === 'resolved-heights') await page.getByTestId('operation-card-how').click()
        stateIsReady = async () => await section.isVisible()
          && await page.getByTestId('operation-card-height-figure').isVisible()
          && await page.getByTestId('operation-card-how-rows').isVisible() === (slot === 'resolved-heights')
      } else {
        const planes = page.getByRole('checkbox', { name: 'Height planes', exact: true })
        if (!await planes.isVisible()) await page.getByTestId('ui2-showcard').getByRole('button', { name: /^Show/ }).first().click()
        if (!await planes.isChecked()) await planes.locator('..').click()
        for (const plane of ['clearance', 'retract', 'feed', 'top', 'bottom']) {
          await check(page, `show-plane-${plane}`, true)
        }
        stateIsReady = async () => await planes.isVisible() && await planes.isChecked()
          && await page.evaluate(() => window.__camStore.getState().viewer.hiddenHeightPlanes.length === 0)
      }
    }
  } else if (slot === 'probing-outside-corner') {
    // Restore WO-2755's simulator-only BEFORE START setup. No cycle is run.
    await page.evaluate(async () => {
      const { createDefaultControllerDefinition } = await import('/src/types/index.ts')
      const s = window.__camStore.getState()
      const definition = createDefaultControllerDefinition(['X', 'Y', 'Z'])
      definition.axes.forEach((axis, i) => {
        axis.stepPin = { port: 1, pin: 2 + i * 2, negate: false }
        axis.dirPin = { port: 1, pin: 3 + i * 2, negate: false }
        axis.softLimitMin = 0
        axis.softLimitMax = [800, 600, 150][i]
      })
      definition.stated = definition.axes.flatMap(axis => ['softLimitMin', 'softLimitMax'].map(end => ({ controller: 'grbl', key: `liencam.axes.${axis.axis}.${end}` })))
      const machine = { ...s.project.machine, id: 'help-simulator', name: 'Help demo router', controller: 'grbl', travel: { x: 800, y: 600, z: 150 }, controllerDefinition: definition }
      s.addMachineToLibrary(machine)
      s.setProjectMachine(machine)
    })
    await enterTab(page, 'control')
    const tid = id => page.getByTestId(id)
    await tid('control-kind-select').selectOption('simulator')
    assert.equal(await tid('control-kind-select').inputValue(), 'simulator')
    await tid('control-connect').click()
    await tid('control-disconnect').waitFor()
    if (/CLEAR/.test(await tid('control-estop').innerText())) await tid('control-estop').click()
    await tid('control-home').click()
    await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor()
    await tid('control-view-machine').click()
    await tid('control-machine-tab-diagnostics').click()
    const nums = text => [...text.matchAll(/-?\d+(?:\.\d+)?/g)].map(m => Number(m[0]))
    const [px, py, pz] = nums(await tid('simulated-part-position').innerText())
    const [sx] = nums(await tid('simulated-part-size').innerText())
    assert.ok([px, py, pz, sx].every(Number.isFinite), 'Actual simulator part coordinates required')
    const start = { x: px + sx - 8, y: py + 8, z: pz + 5 }
    await tid('control-view-main').click()
    if (!await tid('control-mdi-input').isVisible()) await tid('control-console-toggle').click()
    await tid('control-mdi-input').fill(`G21 G90 G53 G0 X${start.x.toFixed(3)} Y${start.y.toFixed(3)} Z${start.z.toFixed(3)}`)
    await tid('control-mdi-input').press('Enter')
    await page.waitForFunction(async expected => {
      const { useMachineControl } = await import('/src/store/machineControlStore.ts')
      const s = useMachineControl.getState()
      return s.mpos && ['x', 'y', 'z'].every(k => Math.abs(s.mpos[k] - expected[k]) < 0.01)
    }, start)
    await page.waitForFunction(() => /idle/i.test(document.querySelector('[data-testid="control-state-chip"]')?.textContent ?? ''))
    await tid('control-view-probing').click()
    await tid('control-work-probe-routine-outsideCorner').click()
    await tid('control-work-probe-corner').selectOption('-+')
    if (!await tid('control-mdi-input').isVisible()) await tid('control-console-toggle').click()
    await tid('probing-step-card').waitFor()
    stateIsReady = async () => {
      const facts = {
        state: await tid('control-state-chip').innerText(),
        step: await tid('probing-step-card').innerText(),
        corner: await tid('control-work-probe-corner').inputValue(),
        startEnabled: await tid('control-probe-run-guided').isEnabled(),
        consoleVisible: await tid('control-mdi-input').isVisible(),
        connection: await page.evaluate(async () => (await import('/src/store/machineControlStore.ts')).useMachineControl.getState().connectionKind),
      }
      const ready = /idle/i.test(facts.state) && /BEFORE START/.test(facts.step)
        && facts.corner === '-+' && facts.startEnabled && facts.consoleVisible && facts.connection === 'simulator'
      if (!ready) throw new Error(`Outside corner setup not ready: ${JSON.stringify(facts)}`)
      return true
    }
  }
  await page.mouse.move(1, 1)
  await capture(`${slot}.png`, { target, provenance: stateIsReady, screenshotOptions: { animations: 'disabled' } })
  if (candidate !== png) await sharp(png).webp({ lossless: true }).toFile(candidate)
  return { slot, route: `node tools/capture/help/reference-images.mjs ${slot}`,
    candidate, candidateSha256: createHash('sha256').update(readFileSync(candidate)).digest('hex'),
    publication: 'candidate only; no published image or historical capture record changed' }
}).catch(error => {
  // The shared harness can discover a late browser error after the conversion.
  // Keep its failure receipt, but never retain a candidate from a failed run.
  for (const file of [png, candidate]) rmSync(file, { force: true })
  throw error
})
console.log(result.resultPath)
