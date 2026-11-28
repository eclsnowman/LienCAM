import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner MC 2026-11-09 9:01 AM CT: Show at the inside canvas corner; stock is a Show row.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { controlFloatingGeometry } from './lib/control-floating-geometry.mjs'
import { withViteCaptureServer, captureProvenancedScreenshot, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const repoRoot = path.resolve(process.env.CAPTURE_REPO || '.')
const phase = process.env.CAPTURE_PHASE || 'after'
const out = runEvidencePath(path.resolve(process.env.CAPTURE_OUT || '.test-scratch/src/tests/evidence/control-top-clean/r3'))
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
    if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
    await page.getByTestId('control-kind-select').selectOption('simulator')
    await page.getByTestId('control-connect').click()
    await page.getByTestId('control-disconnect').waitFor()
    const plain = fs.readFileSync(path.join(repoRoot,'examples/gcode/02-toe-clamps-uccnc.nc'),'utf8')
    // A file fixture with a real LCX1 envelope. The production writer computes its
    // checksums, and the ordinary file input/importer validates and adopts it.
    const withStock = await page.evaluate(async text => {
      const {encodeProgramContextEnvelope,appendProgramContextEnvelope} = await import('/src/lib/post/programContextEnvelope.ts')
      const {computeMotionDigest} = await import('/src/lib/machine/programContext.ts')
      const {UCCNC_CONFIG} = await import('/src/lib/post/dialects/uccnc.ts')
      const digest = `sha256:${'0'.repeat(64)}`
      const block = encodeProgramContextEnvelope({
        version:1, schemaName:'liencam-program-context', source:'live-setup',
        project:{id:'capture-stock-project',name:'Stock fixture'}, setup:{id:'capture-top',name:'Top'}, units:'mm',
        wcs:{id:'capture-wcs',label:'G54',fixtureOffset:54,origin:{x:0,y:0,z:0}},
        stock:{id:'capture-stock',name:'Block',provenance:'authored',coordinateSpace:'setup-wcs',mode:'authored',primitive:'rectangular',material:'',
          position:{x:0,y:0,z:0},bounds:{min:{x:0,y:0,z:-12},max:{x:100,y:60,z:0}},fixtureOffset:54,
          authored:{type:'rectangular',width:100,height:60,depth:12,diameter:null,length:null,offsetX:0,offsetY:0,offsetZTop:0,offsetZBottom:0},fingerprint:digest},
        notes:'',targetParts:[],operations:[],post:{id:'uccnc',label:UCCNC_CONFIG.label},
        motionDigest:computeMotionDigest(text),projectFingerprint:digest,generatedAt:0,
      },UCCNC_CONFIG)
      if (!block.ok) throw new Error(block.reason)
      return appendProgramContextEnvelope(text,block.lines)
    },plain)
    const show = page.getByTestId('control-preview-show')
    const open = async yes => {
      if ((await show.getAttribute('data-open') === 'true') !== yes) await show.locator('.kit-showcard-header').click()
    }
    for (const [state, text] of [['program-loaded',plain],['show-open-none',plain],['show-open-stock',withStock]]) {
      await open(false)
      await page.getByTestId('control-file-input').setInputFiles({name:'02-toe-clamps-uccnc.nc',mimeType:'text/plain',buffer:Buffer.from(text)})
      await page.getByTestId('control-runfrom-plan').waitFor()
      const adopted = await page.evaluate(async () => {
        const {useMachineControl} = await import('/src/store/machineControlStore.ts')
        const s=useMachineControl.getState()
        return {context:s.programContext!==null,source:s.programContext?.source,kind:s.connectionKind,program:s.programName}
      })
      assert.equal(adopted.context,state==='show-open-stock')
      assert.equal(adopted.kind,'simulator')
      await open(state!=='program-loaded')
      for (const [width,height] of [[1920,1080],[3840,1907]]) {
        await page.setViewportSize({width,height})
        await page.mouse.move(1,1)
        await page.waitForTimeout(600)
        const key = `${state}-${width}x${height}`
        const geometry = await page.evaluate(controlFloatingGeometry)
        let availability = null
        if (phase==='after') {
          assert.deepEqual(geometry.collisions,[],key)
          assert.deepEqual(geometry.gaps.filter(g=>!g.pass),[],key)
          assert.equal(geometry.topStockReadoutAbsent,true)
          if (state!=='program-loaded') {
            const row=show.locator('[data-row="intendedStock"]')
            const toggle=row.locator('input')
            const disabled=state==='show-open-none'
            assert.equal(await toggle.getAttribute('aria-disabled'),disabled?'true':null)
            availability={disabled,checked:await toggle.isChecked(),reason:disabled?await row.locator('[role="tooltip"]').innerText():null}
            if (disabled) {
              await row.locator('.kit-toggle-label').hover()
              await page.waitForFunction(() => {
                const el=document.querySelector('[data-row="intendedStock"] [role="tooltip"]')
                return el && getComputedStyle(el).opacity==='1'
              })
              assert.equal(await row.locator('[role="tooltip"]').evaluate(el=>{
                const a=el.getBoundingClientRect(),clip=el.closest('.kit-showcard-options').getBoundingClientRect()
                return a.left>=clip.left && a.right<=clip.right && a.top>=clip.top && a.bottom<=clip.bottom
              }),true,`${key}: stock reason clipped`)
            }
          }
          for (const id of ['control-estop','control-cyclestart','control-feedhold','control-stop-reset']) {
            assert.equal(await page.getByTestId(id).evaluate(el=>{
              const b=el.getBoundingClientRect(),hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)
              return hit===el||el.contains(hit)
            }),true,`${key}: ${id} covered`)
          }
        }
        const shot=await captureProvenancedScreenshot({page,repoRoot,outputPath:path.join(out,`${phase}-${key}.png`),
          sourcePaths:['src/ui2/control','src/components/machine/ProgramPreview.tsx','src/components/machine/ProgramPanel.tsx','src/components/kit/actions/ShowCard.tsx'],
          screenshotOptions:{animations:'disabled'},provenance:async()=>true})
        records.push({key,adopted,availability,geometry,screenshotSha256:shot.hash,source:shot.sourceProvenance})
        fs.writeFileSync(runEvidencePath(path.join(out,`${phase}-captures.json`)),JSON.stringify({phase,records,errors},null,2)+'\n')
        console.log(`${phase}: ${key}`)
      }
    }
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
