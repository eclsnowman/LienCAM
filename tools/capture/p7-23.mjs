// P7-23: a short recording in the running New UI, opening the shipped example.
import { chromium } from 'playwright'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { CHROMIUM_CAPTURE_ARGS, dismissMachineModal, waitForCaptureStore, withViteCaptureServer } from './lib/harness.mjs'

const out = path.resolve('.test-scratch/p7-23/live')
mkdirSync(out, { recursive: true })
await withViteCaptureServer({ port: 5293, timeoutMs: 180000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  const context = await browser.newContext({ viewport: { width: 1680, height: 979 },
    recordVideo: { dir: out, size: { width: 1280, height: 746 } } })
  const startedAt = Date.now()
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) console.log('Main frame:', frame.url()) })
  const errors = []
  const browserNotices = []
  page.on('pageerror', e => {
    const message = String(e)
    if (message.includes('ResizeObserver loop completed with undelivered notifications')) browserNotices.push(message)
    else errors.push(message)
  })
  const measurements = []
  const pause = () => page.waitForTimeout(1800)
  const scene = async (setupId, workspace = 'toolpath') => {
    await page.evaluate(({ setupId, workspace }) => {
      const store = window.__camStore
      const setup = store.getState().project.setups.find(s => s.id === setupId)
      store.getState().setActiveSetup(setupId)
      store.getState().setActiveOperation(setup.operations[0].id)
      window.__p7EnterWorkspace(workspace)
      store.setState(s => ({ viewer: { ...s.viewer, showStock: false, showGrid: false, showHeightPlanes: false, showAxes: true } }))
      const vp = window.__cncViewport
      vp.setCameraView('iso')
      vp.fitProgramPointsPreservingView([{x:75,y:35,z:10}, {x:145,y:85,z:60}])
    }, { setupId, workspace })
    await pause()
  }
  const measure = async (label) => {
    const result = await page.evaluate(label => {
      const p = window.__camStore.getState().project
      return { label, placement: p.modelItemPlacements, setups: p.setups.map(s => ({id:s.id, wcs:s.wcs,
        status:s.operations[0].status, moves:s.operations[0].toolpathMoves?.length ?? 0, error:s.operations[0].errorMessage})) }
    }, label)
    result.elapsedSeconds = (Date.now() - startedAt) / 1000
    measurements.push(result)
    console.log(label, result.setups.map(s => ({id:s.id, status:s.status, moves:s.moves, error:s.error})))
    return result
  }
  const edit = async (values) => {
    await scene('side', 'setup')
    await page.evaluate(() => window.__camStore.getState().openEditSetup('side'))
    for (const [axis, value] of Object.entries(values)) {
      const field = page.getByTestId(`setup-machining-${axis}`).locator('input')
      await field.fill(String(value)); await field.press('Tab')
    }
    await pause()
    await page.getByRole('button', { name:'OK', exact:true }).click()
    await page.getByTestId('setup-form-card').waitFor({ state:'detached' })
    await scene('side')
    await page.getByTestId('ui2-opstrip-generate-all').click()
    await page.waitForFunction(() => !['pending', 'computing'].includes(window.__camStore.getState().project.setups[0].operations[0].status))
    await pause()
  }
  let failure
  try {
    await page.goto(baseUrl, { waitUntil:'domcontentloaded' })
    await waitForCaptureStore(page)
    await dismissMachineModal(page)
    await page.getByRole('button', { name:/Setup Direction Side Hole And Tilted Face/ }).click()
    await page.waitForFunction(() => window.__camStore.getState().project.id === 'setup-direction-example')
    await page.getByTestId('ui2-start-window').waitFor({state:'detached'})
    await page.evaluate(async () => { window.__p7EnterWorkspace = (await import('/src/ui2/shell/workspaces.ts')).enterWorkspace })
    const opened = await measure('Opened from Home > Examples')
    if (opened.setups.some(s => s.status !== 'ready')) throw Error('The shipped example did not open Ready')
    await scene('side', 'setup')
    await page.evaluate(() => window.__camStore.getState().openEditSetup('side'))
    await page.getByTestId('setup-machining-y').waitFor()
    await pause()
    await page.screenshot({ path:path.join(out, 'direction.png') })
    await page.getByRole('button', {name:'OK',exact:true}).click()
    await scene('side')
    await pause()
    await edit({ y:0 })
    const vertical = await measure('Y = 0: vertical setup cannot drill the side')
    if (vertical.setups[0].status === 'ready') throw Error('Expected the side-hole direction refusal')
    await edit({ z:30 })
    const yaw = await measure('Z-only 30 deg: Z stays vertical')
    if (Math.abs(yaw.setups[0].wcs.zAxis.z - 1) > 1e-9) throw Error('Yaw changed setup Z')
    await edit({ y:90, z:0 })
    const restored = await measure('Y = 90 restored: side hole Ready')
    if (restored.setups[0].status !== 'ready') throw Error('Side hole did not regenerate')
    await scene('side', 'setup')
    await page.evaluate(() => window.__camStore.getState().setSelectedGeometry('part'))
    await page.getByTestId('link-card-pos-x').waitFor()
    const shownPlacement = []
    for (const axis of ['x', 'y', 'z']) shownPlacement.push(Number(await page.getByTestId(`link-card-pos-${axis}`).locator('input').inputValue()))
    if (JSON.stringify(shownPlacement) !== '[80,40,15]') throw Error('Shown Placement changed')
    measurements.push({ shownPlacement })
    await pause()
    await page.screenshot({ path:path.join(out, 'placement.png') })
    await scene('tilt', 'setup')
    await page.evaluate(() => window.__camStore.getState().openEditSetup('tilt'))
    await page.getByTestId('setup-machining-x').waitFor()
    await pause()
    await page.getByTestId('setup-machining-help').click()
    await page.getByText('Machining direction: try the saved example', {exact:true}).waitFor()
    await pause()
    await page.evaluate(async () => (await import('/src/help/helpOpen.ts')).closeHelp())
    await page.getByRole('button', {name:'OK',exact:true}).click()
    await scene('tilt')
    await page.getByTestId('ui2-opstrip-generate-all').click()
    await page.waitForFunction(() => window.__camStore.getState().project.setups[1].operations[0].status === 'ready')
    const computed = await measure('Tilted face regenerated')
    if (JSON.stringify(computed.placement) !== JSON.stringify(opened.placement)) throw Error('Part Placement changed')
    const basis = wcs => JSON.stringify({origin:wcs.origin, x:wcs.xAxis, y:wcs.yAxis, z:wcs.zAxis})
    if (basis(computed.setups[1].wcs) !== basis(opened.setups[1].wcs)) throw Error('Compute changed WCS basis')
    await pause()
    await page.getByTestId('sim-mode-simulate').click()
    await page.locator('.ui2-sim-empty[data-testid="sim-frame-error"]').waitFor()
    await page.keyboard.press('Escape')
    await pause()
    await page.screenshot({ path:path.join(out, 'simulation-limit.png') })
    await scene('tilt')
    await page.evaluate(() => window.__camStore.getState().openModal('post-process'))
    await page.getByTestId('post-export').waitFor()
    await page.locator('[data-testid="post-diagnostics"] [data-code="WCS_ROTATED"]').first().waitFor()
    await pause()
    if (!await page.getByTestId('post-export').isDisabled()) throw Error('Tilted export was enabled')
    if (!await page.getByTestId('post-send-to-control').isDisabled()) throw Error('Tilted Send to Control was enabled')
    await page.getByTestId('post-export').hover()
    await page.screenshot({ path:path.join(out, 'post-limit.png') })
    measurements.push({postDiagnostics:await page.getByTestId('post-diagnostics').innerText(), exportDisabled:true, sendDisabled:true})
    await page.getByTestId('post-send-to-control').hover()
    await pause()
    await page.getByTestId('post-cancel').click()
    await scene('tilt', 'control')
    const control = await page.evaluate(async () => {
      const s = (await import('/src/store/machineControlStore.ts')).useMachineControl.getState()
      return {programText:s.programText, stagedProgram:s.stagedProgram, connection:s.connectionPhase}
    })
    if (control.programText || control.stagedProgram) throw Error('Control received a program')
    measurements.push({ control })
    await pause()
    await page.screenshot({ path:path.join(out, 'control.png') })
    await measure('Control remains without a generated tilted program')
  } catch (e) { failure = e; await page.screenshot({ path:path.join(out, 'failure.png') }).catch(() => {}) }
  finally {
    writeFileSync(path.join(out, 'measurements.json'), JSON.stringify({ measurements, errors, browserNotices, failure:failure?.message }, null, 2))
    const video = page.video()
    await context.close()
    if (video) renameSync(await video.path(), path.join(out, 'walkthrough.webm'))
    await browser.close()
  }
  if (failure) throw failure
  if (errors.length) throw Error(JSON.stringify(errors))
})


