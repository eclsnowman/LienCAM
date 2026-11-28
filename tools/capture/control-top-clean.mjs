import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner MC 2026-11-09 6:22 AM CT: compare the New UI top with the supplied mockup.
import fs from 'node:fs'
import path from 'node:path'
import { controlFloatingGeometry } from './lib/control-floating-geometry.mjs'
import { chromium } from 'playwright'
import { withViteCaptureServer, captureProvenancedScreenshot, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const repoRoot = path.resolve(process.env.CAPTURE_REPO || '.')
const phase = process.env.CAPTURE_PHASE || 'after'
const out = runEvidencePath(path.resolve(process.env.CAPTURE_OUT || `.test-scratch/src/tests/evidence/control-top-clean/${phase}`))
fs.mkdirSync(runEvidencePath(out), {recursive:true})
const records = [], errors = []
await withViteCaptureServer({port:Number(process.env.CAPTURE_PORT || 5195),repoRoot,timeoutMs:300000}, async ({baseUrl}) => {
  const browser = await chromium.launch({headless:true,args:CHROMIUM_CAPTURE_ARGS})
  try {
    const page = await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1})
    page.on('pageerror', error => errors.push(error.message))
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
    for (const state of ['not-connected','program-loaded']) {
      if (state === 'program-loaded') {
        if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
        await page.getByTestId('control-kind-select').selectOption('simulator')
        await page.getByTestId('control-connect').click()
        await page.getByTestId('control-disconnect').waitFor()
        await page.getByTestId('control-file-input').setInputFiles(path.join(repoRoot,'examples/gcode/02-toe-clamps-uccnc.nc'))
        await page.getByTestId('control-runfrom-plan').waitFor()
      }
      for (const [width,height] of [[1920,1080],[3840,1907]]) {
        await page.setViewportSize({width,height})
        await page.mouse.move(1,1)
        await page.waitForTimeout(600)
        const name = `${state}-${width}x${height}`
        const shot = await captureProvenancedScreenshot({page,repoRoot,outputPath:path.join(out,`${phase}-${name}.png`),
          sourcePaths:['src/ui2/control','src/components/machine/ProgramPreview.tsx','src/components/machine/ProgramPanel.tsx'],
          screenshotOptions:{animations:'disabled'},provenance:async()=>true})
        const geometry = await page.evaluate(controlFloatingGeometry)
        records.push({name,geometry,screenshotSha256:shot.hash,source:shot.sourceProvenance})
        if (state === 'program-loaded' && phase === 'after') {
          await page.getByTestId('control-preview-show').locator('.kit-showcard-header').click()
          const key = `show-open-${width}x${height}`
          const showShot = await captureProvenancedScreenshot({page,repoRoot,outputPath:path.join(out,`${phase}-${key}.png`),
            sourcePaths:['src/ui2/control','src/components/machine/ProgramPreview.tsx','src/components/machine/ProgramPanel.tsx'],
            screenshotOptions:{animations:'disabled'},provenance:async()=>true})
          records.push({name:key,screenshotSha256:showShot.hash,source:showShot.sourceProvenance})
          await page.getByTestId('control-preview-show').locator('.kit-showcard-header').click()
        }
        console.log(`${phase}: ${name}`)
      }
    }
    if (errors.length) throw new Error(errors.join('\n'))
    fs.writeFileSync(runEvidencePath(path.join(out,`${phase}-captures.json`)),JSON.stringify({phase,records,errors},null,2)+'\n')
  } finally { await browser.close() }
})
