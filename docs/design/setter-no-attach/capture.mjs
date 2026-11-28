// Real New UI, simulator only. Run before editing, then again with --after.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { withViteCaptureServer, dismissMachineModal, closeHomeWindow, CHROMIUM_CAPTURE_ARGS } from '../../../tools/capture/lib/harness.mjs'
const after = process.argv.includes('--after')
const tag = after ? 'after' : 'before'
const out = path.dirname(new URL(import.meta.url).pathname)
await withViteCaptureServer({ port: 54871, repoRoot: process.cwd() }, async ({ baseUrl }) => {
  const sourceFiles = ['src/components/machine/ToolsProbePanel.tsx', 'src/components/machine/ProbingPanel.tsx', 'src/components/machine/ProgramPanel.tsx', 'src/help/topics/machine/index.ts']
  const sourceHashes = Object.fromEntries(sourceFiles.map(p => [p, createHash('sha256').update(fs.readFileSync(p)).digest('hex')]))
  const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(baseUrl)
    await page.waitForFunction(() => !!window.__camStore)
    await dismissMachineModal(page)
    await closeHomeWindow(page)
    await page.evaluate(async () => {
      const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
      const machine = createLienCncMachine()
      const st = window.__camStore.getState()
      st.addMachineToLibrary(machine)
      st.setProjectMachine(machine)
      const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
    })
    await page.getByTestId('ui2-tab-control').click()
    if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
    await page.getByTestId('control-kind-select').selectOption('simulator')
    await page.getByTestId('control-connect').click()
    await page.getByTestId('control-disconnect').waitFor()
    if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
    await page.getByTestId('control-home').click()
    await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
    await page.getByTestId('control-view-tools').click()
    // The simulator reports T0 on connect; model the bridge's unknown-tool state.
    await page.evaluate(async () => {
      const { useMachineControl } = await import('/src/store/machineControlStore.ts')
      useMachineControl.getState().setActiveTool(null)
    })
    const measure = page.getByTestId('control-probe-measure')
    const facts = async () => page.evaluate(async () => {
      const { useMachineControl } = await import('/src/store/machineControlStore.ts')
      const st = useMachineControl.getState()
      const measure = document.querySelector('[data-testid="control-probe-measure"]')
      return { viewport: [innerWidth, innerHeight], dpr: devicePixelRatio, measureDisabled: measure?.disabled,
        measureHover: measure?.getAttribute('data-tooltip'), activeTool: st.activeTool,
        attachOptions: document.querySelectorAll('[data-testid="control-tool-attach-measurement"]').length,
        resultBoxes: document.querySelectorAll('[data-testid="control-probe-status"], [data-testid="control-tool-available-measurement"]').length,
        console: st.consoleLines.map(l => l.text), workOffsets: st.offsets, tlo: st.tlo }
    })
    const noTool = await facts()
    assert.equal(noTool.measureDisabled, after)
    if (after) {
      await measure.hover({ force: true })
      await page.getByRole('tooltip').filter({ hasText: noTool.measureHover }).waitFor()
    } else await page.mouse.move(1, 1)
    await page.screenshot({ path: path.join(out, `${tag}-no-tool.png`) })
    if (!after) {
      await measure.click()
      await page.waitForFunction(() => !document.querySelector('[data-testid="control-probe-measure"]').disabled, null, { timeout: 120000 })
    }
    await page.getByTestId('control-tool-add-input').fill('1')
    await page.getByTestId('control-tool-add').click()
    if (after) {
      await measure.click()
      await page.waitForFunction(() => !document.querySelector('[data-testid="control-probe-measure"]').disabled, null, { timeout: 120000 })
    }
    await page.mouse.move(1, 1)
    await page.waitForTimeout(300)
    const measured = await facts()
    assert.equal(measured.attachOptions, after ? 0 : 1)
    assert.equal(measured.resultBoxes, after ? 0 : 2)
    if (after) {
      assert.equal(measured.activeTool, 1)
      assert.deepEqual(measured.workOffsets, noTool.workOffsets)
    }
    await page.screenshot({ path: path.join(out, `${tag}-measured.png`) })
    assert.deepEqual(errors, [])
    fs.writeFileSync(path.join(out, `${tag}.json`), JSON.stringify({ source: process.env.CAPTURE_SOURCE || 'working tree', sourceCommit, sourceHashes, noTool, measured, errors }, null, 2) + '\n')
    console.log(JSON.stringify({ tag, noTool, measured }))
  } finally { await browser.close() }
})
