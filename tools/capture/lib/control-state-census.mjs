// Production New UI, isolated simulator session. No hardware connection.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { controlFloatingGeometry } from './control-floating-geometry.mjs'
import { withViteCaptureServer, captureProvenancedScreenshot, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './harness.mjs'

export async function runControlStateCensus({ repoRoot, out, asserting }) {
  const records = [], failures = [], errors = []
  fs.mkdirSync(out,{recursive:true})
  fs.rmSync(path.join(out,'failure.png'),{force:true})
  const sizes = [[1920,1080], [1024,600], [3840,2160]]
  await withViteCaptureServer({ port:Number(process.env.CAPTURE_PORT || 5193), repoRoot, timeoutMs:300000 }, async ({baseUrl}) => {
    const browser = await chromium.launch({headless:true,args:CHROMIUM_CAPTURE_ARGS})
    const page = await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1})
    // Own the timers before the app creates the simulator's motion interval.
    await page.clock.install()
    let clockPaused = false
    page.on('pageerror', error => errors.push(error.message))
    const state = () => page.evaluate(async () => {
      const {useMachineControl} = await import('/src/store/machineControlStore.ts')
      const s = useMachineControl.getState()
      return {connection:s.connectionPhase,kind:s.connectionKind,machine:s.machineState,job:s.job.phase,
        program:s.job.name,staged:s.stagedProgram!==null,alarm:s.alarm}
    })
    const waitMachine = value => page.waitForFunction(async value => {
      const {useMachineControl} = await import('/src/store/machineControlStore.ts')
      return useMachineControl.getState().machineState === value
    }, value)
    const capture = async name => {
      for (const [width,height] of sizes) {
        await page.setViewportSize({width,height})
        await page.mouse.move(1,1)
        if (clockPaused) await page.clock.runFor(100)
        else await page.waitForTimeout(350)
        // ResizeObserver publishes logical anchor sizes on the next frame.
        // Wait for those anchors, rather than measuring a pending resize.
        await page.waitForFunction(() => {
          const root = document.querySelector('[data-testid="ui2-control-run"]')
          return [
            ['.control-program-source','--control-load-height','offsetHeight'],
            ['.ui2-control-preview-cube','--control-cube-width','offsetWidth'],
            ['.control-transport','--control-progress-height','offsetHeight'],
            ['.ui2-control-run-section','--control-run-height','offsetHeight'],
          ].every(([selector,property,dimension]) => {
            const el = root.querySelector(selector)
            return el && Number.parseFloat(root.style.getPropertyValue(property)) === el[dimension]
          })
        })
        const geometry = await page.evaluate(controlFloatingGeometry)
        const facts = await state()
        const expected = {
          'not-connected':['disconnected','unknown','empty'],
          'connected-no-program':['connected','idle','empty'],
          alarm:['connected','alarm','empty'],
          homing:['connected','home','empty'],
          'program-loaded':['connected','idle','ready'],
          running:['connected','run','streaming'],
          held:['connected','hold','paused'],
          stopped:['connected','idle','ready'],
        }[name]
        assert.deepEqual([facts.connection,facts.machine,facts.job],expected,`${name}: wrong captured state`)
        const checks = await page.evaluate(() => {
          const stop = document.querySelector('[data-testid="control-estop"]')
          const b = stop.getBoundingClientRect()
          const hit = document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)
          const hint = document.querySelector('.control-preview-empty')
          return {stopCount:document.querySelectorAll('[data-testid="control-estop"]').length,
            stopUncovered:hit===stop||stop.contains(hit),overflow:document.documentElement.scrollWidth>innerWidth,
            hint:hint?.textContent ?? null}
        })
        // Owner 2026-11-09: no generic empty-preview hint in the New UI.
        if (['not-connected','connected-no-program','alarm','homing'].includes(name)) {
          assert.equal(checks.hint, null, `${name}: obsolete empty preview hint`)
        }
        const problems = [
          ...geometry.collisions.map(c => `overlap: ${c.a} / ${c.b} (${c.width} x ${c.height})`),
          ...geometry.gaps.filter(g => !g.pass).map(g => `gap: ${g.id} = ${g.logicalPx}`),
          ...(checks.stopCount!==1 || !checks.stopUncovered ? ['E-STOP covered or duplicated'] : []),
          ...(checks.overflow ? ['horizontal page overflow'] : []),
        ]
        if (problems.length) failures.push({name,width,height,problems})
        const record = {name,width,height,state:facts,checks,geometry}
        if (width===1920) {
          const shot = await captureProvenancedScreenshot({page,repoRoot,outputPath:path.join(out,`${name}-1920x1080-dark.png`),
            sourcePaths:['src/ui2/control','src/components/machine/ProgramPreview.tsx','src/components/machine/ControlPage.tsx'],
            screenshotOptions:{animations:'disabled'},provenance:async()=>true})
          record.screenshotSha256 = shot.hash
          record.source = shot.sourceProvenance
        }
        records.push(record)
        console.log(`${name} ${width}x${height}: ${problems.length ? problems.join('; ') : 'clear'}`)
        fs.writeFileSync(path.join(out,'states.json'),JSON.stringify({asserting,records,failures,errors},null,2)+'\n')
        // Scrolling the compact display must still expose its last camera command.
        const lastCamera = page.getByTestId('control-preview-fit-program')
        await lastCamera.evaluate(el => el.scrollIntoView({block:'nearest'}))
        if (clockPaused) await page.clock.runFor(50)
        assert.equal(await lastCamera.evaluate(el => {
          const b = el.getBoundingClientRect()
          const hit = document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)
          return hit===el || el.contains(hit)
        }), true, `${name} ${width}: camera command covered`)
        record.checks.cameraReachable = true
        await page.getByTestId('control-display-controls').evaluate(el => { el.scrollTop=0 })
      }
      await page.setViewportSize({width:1920,height:1080})
    }
    try {
      await page.goto(`${baseUrl}?newui=1`)
      await page.waitForFunction(() => !!window.__camStore)
      await dismissMachineModal(page)
      const home = page.getByTestId('ui2-start-window')
      if (await home.isVisible()) await home.locator('[data-kit-close]').click()
      await page.evaluate(async () => {
        const {useUiPrefs} = await import('/src/store/uiPrefs.ts')
        useUiPrefs.getState().setUiColorMode('dark')
      })
      await page.getByTestId('ui2-tab-control').click()
      await capture('not-connected')
      if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
      await page.getByTestId('control-kind-select').selectOption('simulator')
      await page.getByTestId('control-connect').click()
      await page.getByTestId('control-disconnect').waitFor()
      if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
      await waitMachine('idle')
      await capture('connected-no-program')
      await page.getByTestId('control-estop').click()
      await waitMachine('alarm')
      await capture('alarm')
      await page.getByTestId('control-estop').click()
      await waitMachine('idle')
      // Hold the real simulator's brief homing phase while each size is drawn.
      // Only browser time is paused; no controller/store state is fabricated.
      await page.clock.pauseAt(new Date(Date.now()+100))
      clockPaused = true
      await page.getByTestId('control-home').click()
      await waitMachine('home')
      await capture('homing')
      clockPaused = false
      await page.clock.resume()
      await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({timeout:60000})
      await page.getByTestId('control-file-input').setInputFiles(path.join(repoRoot,'examples/gcode/02-toe-clamps-uccnc.nc'))
      await page.getByTestId('control-runfrom-plan').waitFor()
      await capture('program-loaded')
      await page.getByTestId('control-cyclestart').click()
      await waitMachine('run')
      await capture('running')
      await page.getByTestId('control-feedhold').click()
      await waitMachine('hold')
      await capture('held')
      await page.getByTestId('control-stop-reset').click()
      await waitMachine('idle')
      await capture('stopped')
      fs.writeFileSync(path.join(out,'states.json'),JSON.stringify({asserting,records,failures,errors},null,2)+'\n')
      assert.deepEqual(errors,[], 'browser errors')
      if (asserting) assert.deepEqual(failures,[], 'Control state layout census')
    } catch (error) {
      await page.screenshot({path:path.join(out,'failure.png')})
      console.error('Last state:', await state())
      throw error
    } finally { await browser.close() }
  })
}
