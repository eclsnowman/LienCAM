import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import ts from 'typescript'
import { captureProvenancedScreenshot, closeHomeWindow, dismissMachineModal, withViteCaptureServer } from '../../../tools/capture/lib/harness.mjs'
import { persistCaptureProvenance } from '../../../tools/capture/shoot.mjs'
import { chooseBrowserControlView } from '../support/newUiBrowser.mjs'
import { unusedCapturePort } from '../support/capturePort'

const root = realpathSync.native(path.resolve(process.env.MACHINE_TEXT_REPO_ROOT ?? '.'))
const screens = [[1680, 979], [1680, 1050], [3840, 2160]]
const testHash = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex')
// Execute the existing no-scroll oracle verbatim, without registering or editing that PR's test.
// Transpilation removes its TypeScript annotations before it runs in the real browser.
const oracleSource = readFileSync('src/tests/ui2-layout/controlNoScroll.ownerScreens.test.ts', 'utf8')
const oracleAst = ts.createSourceFile('oracle.ts', oracleSource, ts.ScriptTarget.Latest, true)
const oracle = oracleAst.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'findings')
if (!oracle) throw new Error('The owner-screen no-scroll oracle is missing')
const oracleJs = ts.transpileModule(oracle.getText(oracleAst), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText
const noScroll = `${oracleJs}\nfindings(['.control-gcode-list', '.control-console-lines', '.control-console-body'])`

async function session(page: Page) {
  return page.evaluate<{
    machine: string; connection: string; machineState: string; phase: string; feed: number
    sent: number; acked: number; program: string; ready: boolean; toolChange: unknown
  }>(`(async () => {
    const { useMachineControl } = await import('/src/store/machineControlStore.ts');
    const { useCamStore, controlMachine } = await import('/src/store/index.ts');
    const s = useMachineControl.getState();
    return { machine: controlMachine(useCamStore.getState())?.name, connection: s.connectionKind,
      machineState: s.machineState, phase: s.job.phase, feed: s.feed,
      sent: s.job.sentLines, acked: s.job.ackedLines, program: s.job.name,
      ready: s.programReadiness.ready, toolChange: s.toolChange };
  })()`)
}

async function columnWidth(page: Page, view: string, width: string) {
  // Probing has a fixed native rail, with no resize handle.
  if (view === 'probing') return
  const handle = view === 'main' ? page.getByTestId('ui2-control-width-right')
    : page.getByTestId(view === 'tools' ? 'control-tools-split-bar' : 'control-probing-split-bar')
  await handle.focus()
  if (view === 'main') {
    await page.keyboard.press('Home')
    if (width !== 'default') {
      const narrow = await handle.evaluate(el => el.getBoundingClientRect().left < innerWidth / 2 ? 'Shift+ArrowLeft' : 'Shift+ArrowRight')
      const key = width === 'narrow' ? narrow : narrow === 'Shift+ArrowLeft' ? 'Shift+ArrowRight' : 'Shift+ArrowLeft'
      for (let i = 0; i < 12; i++) await page.keyboard.press(key)
    }
  } else if (width === 'default') await handle.dblclick()
  else await page.keyboard.press(width === 'narrow' ? 'Home' : 'End')
  await page.mouse.move(1, 1)
  await page.waitForTimeout(500)
}

// Owner 2026-11-22: choices and Jog text read whole. Review #2108 adds loaded V2 qualification.
it('keeps V2 choices and loaded idle/running Jog text visible without scrolling at the owner sizes', async () => {
  const phase = process.env.MACHINE_TEXT_CAPTURE_PHASE
  const out = path.resolve('.test-scratch/p3-12/round2', phase ?? 'check')
  mkdirSync(out, { recursive: true })
  const records: unknown[] = []
  const shots: Record<string, Awaited<ReturnType<typeof captureProvenancedScreenshot>>> = {}
  const failures: string[] = []
  let browserVersion = ''
  const shot = async (page: Page, name: string) => {
    if (!phase) return
    shots[name] = await captureProvenancedScreenshot({ page, outputPath: path.join(out, `${name}.png`),
      repoRoot: root, provenance: () => true })
  }
  const measure = async (page: Page, width: number, height: number, stage: string, view: string, column: string, connected: boolean) => {
    await page.locator('[data-testid="control-jog-gamepad-status"]:visible').waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(250)
    const jog = await page.locator('[data-testid="control-jog-gamepad-status"]:visible').evaluate(status => {
      const header = status.closest<HTMLElement>('.panel-header')!
      const readout = header.querySelector<HTMLElement>('[data-testid="control-jog-collapsed-values"]')!
      const clipped: string[] = []
      for (const el of [header.querySelector<HTMLElement>('.jog-panel-title')!, status, ...readout.querySelectorAll<HTMLElement>('.control-jog-readout-part')]) {
        const range = document.createRange()
        range.selectNodeContents(el)
        for (const text of range.getClientRects()) {
          for (let p: Element | null = el; p; p = p.parentElement) {
            const box = p.getBoundingClientRect(), cs = getComputedStyle(p)
            if ((p === header || cs.overflowX !== 'visible') && (text.left < box.left - 1 || text.right > box.right + 1)) clipped.push(el.textContent ?? '')
            if ((p === header || cs.overflowY !== 'visible') && (text.top < box.top - 1 || text.bottom > box.bottom + 1)) clipped.push(el.textContent ?? '')
          }
        }
      }
      const parts = [...header.children].filter(el => el instanceof HTMLElement && el.getBoundingClientRect().width > 0)
      const h = header.getBoundingClientRect()
      // Every header control and text part occupies the same line, inside its header.
      for (const el of parts) {
        const r = el.getBoundingClientRect()
        if (r.left < h.left - 1 || r.right > h.right + 1 || r.top < h.top - 1 || r.bottom > h.bottom + 1)
          clipped.push('header item outside: ' + (el.getAttribute('data-testid') ?? el.className))
      }
      const centers = parts.map(el => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2)
      if (Math.max(...centers) - Math.min(...centers) > 1)
        clipped.push('header is not single-line')
      return { status: status.textContent, tooltip: status.getAttribute('data-tooltip'), readout: readout.textContent, headerHeight: header.clientHeight,
        statusWidth: status.clientWidth, statusTextWidth: status.scrollWidth,
        headerParts: parts.map(el => ({ name: el.getAttribute('data-testid') ?? el.className,
          width: el.getBoundingClientRect().width, font: getComputedStyle(el).font,
          center: el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 })),
        gap: getComputedStyle(header).gap, padding: getComputedStyle(header).padding, clipped }
    })

    const state = await session(page)
    const fit = view === 'main' ? await page.evaluate<string[]>(noScroll) : await page.locator('[data-testid="control-jog-gamepad-status"]:visible').evaluate(status => {
      const panel = status.closest('section')!
      // P11-8 changed Main's columns to divs; use the rail's identity, not its tag.
      const rail = panel.closest('.control-col, .control-tools-jog, .pbn-col-right')!
      return [panel, panel.querySelector('.panel-body'), rail, rail.querySelector('.control-col-scroll')]
        .filter((el): el is HTMLElement => el instanceof HTMLElement)
        .flatMap(el => [
          ...(el.scrollHeight > el.clientHeight + 1 ? [`${el.className} scrolls vertically by ${el.scrollHeight - el.clientHeight}`] : []),
          ...(el.scrollWidth > el.clientWidth + 1 ? [`${el.className} scrolls horizontally by ${el.scrollWidth - el.clientWidth}`] : []),
        ])
    })
    const geometry = await page.locator('[data-testid="control-jog-gamepad-status"]:visible').evaluate(el => {
      const header = el.closest('.panel-header')!, fold = header.querySelector('[data-testid="control-jog-toggle"]')!
      const h = header.getBoundingClientRect(), f = fold.getBoundingClientRect()
      const rail = header.closest('.control-col, .control-tools-jog, .pbn-col-right')!.getBoundingClientRect()
      const body = header.parentElement!.querySelector<HTMLElement>('.control-jog-body')!
      const rect = (el: Element | Range) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return { x, y, width, height }
      }
      return { railWidth: rail.width, headerHeight: h.height, bodyHeight: body.getBoundingClientRect().height,
        bodyGap: getComputedStyle(body).rowGap, dpr: devicePixelRatio,
        header: rect(header),
        controls: [...header.parentElement!.querySelectorAll('button, input, select')]
          .map(control => ({ id: control.getAttribute('data-testid') ?? control.getAttribute('aria-label'), ...rect(control) })),
        text: [...header.querySelectorAll<HTMLElement>('[data-gamepad-phase], .control-jog-readout-part')].map(text => {
          const range = document.createRange()
          range.selectNodeContents(text)
          return { text: text.textContent, box: rect(text), glyphs: rect(range),
            font: getComputedStyle(text).font, lineHeight: getComputedStyle(text).lineHeight }
        }),
        foldInside: f.left >= h.left && f.right <= h.right && f.top >= h.top && f.bottom <= h.bottom }
    })
    if (stage === 'running' && (state.phase !== 'streaming' || state.machineState !== 'run')) fit.push(`not actually running: ${JSON.stringify(state)}`)
    if (stage === 'idle' && state.machineState !== 'idle') fit.push(`not idle: ${state.machineState}`)
    if (!geometry.foldInside) fit.push('fold outside header')
    if (jog.status !== (connected ? 'Connected' : 'Disconnected')) fit.push('expected ' + (connected ? 'Connected' : 'Disconnected') + ', got ' + jog.status)
    if (!jog.tooltip) fit.push('missing full status tooltip')
    records.push({ width, height, stage, view, column, connected, state, jog, geometry, fit })
    writeFileSync(path.join(out, 'progress.json'), JSON.stringify(records, null, 2))
    failures.push(...[...jog.clipped.map(text => `Jog clips ${text}`), ...fit].map(f => `${width}x${height} ${stage} ${view} ${column} ${connected ? "connected" : "disconnected"}: ${f}`))
  }
  try {
    await withViteCaptureServer({ port: await unusedCapturePort(), repoRoot: root, watch: false }, async ({ baseUrl }) => {
      const browser = await chromium.launch({ headless: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
      browserVersion = browser.version()
      try {
        for (const [width, height] of screens) {
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
          try {
            await page.goto(`${baseUrl}?newui=1`)
            await page.waitForFunction(() => Boolean((window as unknown as { __camStore: unknown }).__camStore), null, { timeout: 120_000 })
            await dismissMachineModal(page)
            await closeHomeWindow(page)
            await page.evaluate(`(async () => {
              const { useCamStore } = await import('/src/store/index.ts');
              const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts');
              const { useUiPrefs } = await import('/src/store/uiPrefs.ts');
              const { standardGamepadJogPrefs } = await import('/src/lib/machine/gamepadJogInput.ts');
              const m = { ...createLienCncMachine(), coolantCapability: { mist: false, flood: false, vacuum: { onCode: 'M7' } } };
              useCamStore.setState({ machineLibrary: [m], machineChoiceRequired: false });
              useCamStore.getState().setProjectMachine(m);
              useUiPrefs.getState().setUiColorMode('dark');
              useUiPrefs.getState().setGamepadJog(standardGamepadJogPrefs('Standard gamepad [4 axes, 17 buttons]'));
              Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => window.__p3NoPad ? [] : [{
                id: 'Standard gamepad', index: 0, connected: true, mapping: 'standard', timestamp: performance.now(),
                axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }))
              }] });
            })()`)
            await page.getByTestId('ui2-tab-control').click()
            if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
            await page.getByTestId('control-kind-select').selectOption('simulator')
            await page.getByTestId('control-connect').click()
            await page.getByTestId('control-disconnect').waitFor()
            if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
            await page.getByTestId('control-home').click()
            await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60_000 })
            const mdi = page.getByTestId('control-mdi-input')
            await mdi.fill('G53 G0 X100 Y100 Z60')
            await mdi.press('Enter')
            await page.waitForTimeout(8000)
            await page.getByTestId('control-zero-all').click()
            await page.waitForTimeout(800)
            await page.evaluate(`(async () => {
              const { useMachineActions } = await import('/src/store/machineActionsStore.ts');
              const { useCamStore, controlMachine } = await import('/src/store/index.ts');
              const id = controlMachine(useCamStore.getState()).id;
              for (const label of ['Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change'])
                useMachineActions.getState().addCustom(id, { id: 'gate-' + label, label, color: 'cyan', lines: ['G4 P0'] });
            })()`)
            if (await page.getByTestId('control-offsets-show-all').count()) await page.getByTestId('control-offsets-show-all').click()
            await page.getByTestId('control-file-input').setInputFiles(path.join(root, 'examples/gcode/02-toe-clamps-uccnc.nc'))
            await page.getByTestId('control-jog-gamepad-toggle').click()
            await page.waitForTimeout(1500)
            // These are actual simulator states, never synthetic job-phase snapshots.
            for (const stage of ['idle', 'running']) {
              await chooseBrowserControlView(page, 'main')
              if (stage === 'running') {
                await page.getByTestId('control-cyclestart').click()
                await page.waitForTimeout(500)
                // No job state is written by the fixture.
                // The manual first-tool change is answered by a fresh Z zero and a second Cycle Start.
                if ((await session(page)).phase !== 'streaming') {
                  await page.getByTestId('control-zero-z').click()
                  await page.waitForTimeout(800)
                  await page.getByTestId('control-cyclestart').click()
                }
                await expect.poll(() => session(page), { timeout: 15_000 }).toMatchObject({
                  connection: 'simulator', phase: 'streaming', machineState: 'run',
                })
              }
              for (const view of ['main', 'tools', 'probing']) {
                await chooseBrowserControlView(page, view)
                for (const column of view === 'probing' ? ['fixed'] : ['default', 'narrow', 'wide']) {
                  await columnWidth(page, view, column)
                  for (const connected of [true, false]) {
                    await page.evaluate(value => { (window as unknown as { __p3NoPad: boolean }).__p3NoPad = !value }, connected)
                    await measure(page, width, height, stage, view, column, connected)
                    if (width === 1680 && height === 979 && connected && stage === 'running' && view === 'tools' && column === 'default')
                      await shot(page, 'control-tools-running-1680x979')
                    if (connected && stage === 'idle' && view === 'main' && column === 'default' && height !== 1050) await shot(page, `control-main-${width}x${height}`)
                  }
                }
              }
            }
            await chooseBrowserControlView(page, 'main')
            await page.getByTestId('control-stop-reset').click()
            await chooseBrowserControlView(page, 'machine')
            await page.getByTestId('machine-def-tab-machine').click()
            await page.getByTestId('machine-def-panel-axis-table').waitFor()
            await page.waitForTimeout(500)
            const table = await page.evaluate(() => {
              const canvas = document.createElement('canvas').getContext('2d')!
              return [...document.querySelectorAll<HTMLSelectElement>('[data-testid="machine-def-panel-axis-table"] select')].map(el => {
                const cs = getComputedStyle(el)
                canvas.font = cs.font
                const text = el.selectedOptions[0].textContent ?? ''
                const needed = canvas.measureText(text).width
                const available = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
                return { label: el.getAttribute('aria-label'), text, needed, available, clipped: needed > available + 1 }
              })
            })

            records.push({ width, height, table })
            failures.push(...table.filter(x => x.clipped).map(x => `${width}: ${x.label} clips ${x.text} (${x.needed} > ${x.available})`))
            if (height !== 1050) await shot(page, `control-machine-${width}x${height}`)
          } finally { await page.close() }
        }
      } finally { await browser.close() }
    })
  } finally {
    writeFileSync(path.join(out, 'facts.json'), JSON.stringify({ platform: process.platform, architecture: process.arch,
      browserVersion, testHash, oracleSha256: createHash('sha256').update(oracleSource).digest('hex'), records, failures }, null, 2) + '\n')
    if (Object.keys(shots).length) persistCaptureProvenance({ provenancePath: path.join(out, 'provenance.json'), shots })
  }
  expect(failures, failures.join('\n')).toEqual([])
}, 600_000)
