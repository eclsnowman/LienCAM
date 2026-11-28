// Real New UI evidence for P4-machine-session-1120. Simulator only.
// node tools/capture/control-cleanup-round2.mjs <main|head|new> [checkout]
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { runCaptureHarness } from './lib/harness.mjs'

const label = process.argv[2]
assert.ok(['main', 'head', 'new'].includes(label))
const repoRoot = path.resolve(process.argv[3] || '.')
const outDir = path.resolve('docs/design/control-cleanup-1120/round2', label)
const program = [
  '(Control cleanup)', '(T1 6mm flat)', 'G21 G90 G54', 'M3 S12000',
  'G0 X0 Y0', 'G0 Z5', 'G1 Z-2 F300', 'G1 X10 Y0 F600',
  'G1 X20 Y0', 'G1 X20 Y20', 'M5', 'M30',
].join('\n')

await runCaptureHarness({ port: label === 'main' ? 5198 : 5197, outDir, repoRoot, viewport: { width: 1680, height: 979 }, timeoutMs: 300000 }, async ({ page, capture }) => {
  page.on('requestfailed', request => console.log('REQUEST FAILED', request.url(), request.failure()))
  page.on('console', message => { if (message.type() === 'error') console.log('CONSOLE ERROR', message.text(), message.location()) })
  // No desktop bridge supervisor on this Linux capture host. Only its optional
  // status discovery is stubbed; the simulator and all machine actions are real.
  await page.route('http://127.0.0.1:8326/status', route => route.fulfill({
    status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: 'null',
  }))
  await page.evaluate(async () => {
    const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
    const { useUiPrefs } = await import('/src/store/uiPrefs.ts')
    const machine = createLienCncMachine()
    const st = window.__camStore.getState()
    st.setProjectMachine(machine)
    st.setControlSessionMachine(machine)
    useUiPrefs.setState({ machineConsoleCollapsed: false })
    useUiPrefs.getState().setUiColorMode('dark')
  })
  await page.getByTestId('ui2-tab-control').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
  await page.evaluate(async () => {
    const m = await import('/src/lib/machine/machineSession.ts')
    for (const line of ['G10 L2 P1 X300 Y300 Z30', 'G90 G53 G0 Z100', 'G90 G53 G0 X300 Y300']) {
      const result = await m.sendAppCommandAwait(line)
      if (!result?.ok) throw new Error(`${line}: ${result?.message}`)
    }
  })
  await page.waitForTimeout(500)
  await page.waitForFunction(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    const s = useMachineControl.getState()
    return s.machineState === 'idle' && Math.abs(s.mpos.x - 300) < 0.01 && Math.abs(s.mpos.y - 300) < 0.01 && Math.abs(s.mpos.z - 100) < 0.01
  }, null, { timeout: 60000 })
  await page.getByTestId('control-file-input').setInputFiles({ name: 'control-cleanup.nc', mimeType: 'text/plain', buffer: Buffer.from(program) })
  await page.waitForFunction(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    return useMachineControl.getState().job.name === 'control-cleanup.nc'
  })
  await page.waitForFunction(() => document.querySelector('[data-testid="control-state-chip"]')?.textContent?.trim() === 'Idle')

  const facts = {}
  async function shots(state) {
    for (const [width, height] of [[1680, 979], [1280, 800]]) {
      await page.setViewportSize({ width, height })
      await page.mouse.move(1, 1)
      await page.waitForTimeout(1000)
      if (state === 'measure') {
        await page.getByTestId('control-probe-measure').scrollIntoViewIfNeeded()
      }
      const name = `${state}-${width}x${height}.png`
      facts[name] = await page.evaluate(() => {
        const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
        const box = e => {
          if (!visible(e)) return null
          const r = e.getBoundingClientRect()
          return { x: r.x, y: r.y, width: r.width, height: r.height, text: e.innerText, value: e.value }
        }
        const test = id => box(document.querySelector(`[data-testid="${id}"]`))
        return {
          dpr: devicePixelRatio, overflow: document.documentElement.scrollWidth > innerWidth,
          position: box(document.querySelector('[data-module="position"]')),
          droHead: box(document.querySelector('.control-dro-head')),
          live: box(document.querySelector('.control-dro-body .control-live-row')),
          runFrom: test('control-runfrom-planbox'),
          runFromInPreview: !!document.querySelector('[data-testid="control-runfrom-planbox"]')?.closest('.control-preview-stage'),
          program: box(document.querySelector('.control-gcode-list')),
          console: box([...document.querySelectorAll('[data-testid="control-console"]')].find(visible)),
          consoleInstances: document.querySelectorAll('[data-testid="control-console"]').length,
          measureResult: test('control-probe-status'),
          readouts: [...document.querySelectorAll('[data-testid]')].filter(e => visible(e)
            && /control-(active-|.*(?:feed|spindle|tool|state|line|progress|wcs))/.test(e.dataset.testid)
            && (e.innerText || e.value)).map(e => ({ id: e.dataset.testid, ...box(e) })),
        }
      })
      if (label === 'new') {
        const m = facts[name]
        assert.equal(m.overflow, false, name)
        if (state === 'control') assert.ok(m.droHead.height > 0 && m.live.width > 200, `${name}: headings and live readings have room`)
        if (state === 'runfrom') {
          assert.equal(m.runFromInPreview, false, name)
          assert.ok(Math.abs(m.runFrom.x - m.program.x) < 1 && m.runFrom.width <= m.program.width + 1, `${name}: confirmation beside Program`)
        }
        if (state === 'measure') {
          assert.equal(m.consoleInstances, 1, name)
          assert.equal(m.measureResult, null, name)
          assert.ok(m.console, `${name}: shared console visible`)
        }
      }
      await capture(name, {
        provenance: async p => p.evaluate(async (state) => {
          const { useMachineControl } = await import('/src/store/machineControlStore.ts')
          const s = useMachineControl.getState()
          const visible = id => [...document.querySelectorAll(`[data-testid="${id}"]`)].some(e => e.getClientRects().length)
          return !!document.querySelector('[data-ui2]') && devicePixelRatio === 1 && s.connectionKind === 'simulator'
            && (state === 'control' ? visible('control-file-input') || !!document.querySelector('.control-program-panel')
              : state === 'runfrom' ? visible('control-runfrom-planbox') : visible('control-probe-measure'))
        }, state),
      })
      console.log(`${label}/${name}`)
    }
  }

  await shots('control')
  await page.getByTestId('control-runfrom-input').fill('9')
  await page.getByTestId('control-runfrom-input').press('Enter')
  await page.getByTestId('control-runfrom-plan').click()
  await page.getByTestId('control-runfrom-planbox').waitFor()
  await shots('runfrom')
  await page.getByTestId('control-runfrom-planbox').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.setViewportSize({ width: 1680, height: 979 })
  await page.getByTestId('control-view-tools').click()
  if (!await page.getByTestId('control-tools-table').getByTestId('control-tool-row-1').count()) {
    await page.getByTestId('control-tool-add-input').fill('1')
    await page.getByTestId('control-tool-add').click()
  }
  await page.getByTestId('control-tools-table').getByTestId('control-tool-row-1').click()
  await page.getByTestId('control-probe-measure').click()
  await page.waitForFunction(() => {
    const e = document.querySelector('[data-testid="control-probe-measure"]')
    return e && !e.disabled
  }, null, { timeout: 120000 })
  await shots('measure')
  facts.consoleLines = await page.evaluate(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts')
    return useMachineControl.getState().consoleLines.map(l => l.text)
  })
  fs.writeFileSync(path.join(outDir, 'measurements.json'), JSON.stringify(facts, null, 2) + '\n')
  return { label, states: ['control', 'runfrom', 'measure'], sizes: ['1680x979', '1280x800'], dpr: 1 }
})
