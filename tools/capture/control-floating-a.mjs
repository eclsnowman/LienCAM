import { fixturePath, runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner MC 2026-11-08 11:06 PM CT: production New UI, simulator only.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { runControlStateCensus } from './lib/control-state-census.mjs'
import { controlFloatingGeometry } from './lib/control-floating-geometry.mjs'
import { withViteCaptureServer, captureProvenancedScreenshot, dismissMachineModal, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'

const repoRoot = path.resolve(process.env.CAPTURE_REPO || '.')
const stateCensus = process.argv.includes('--states') || process.argv.includes('--assert')
const out = runEvidencePath(path.resolve(process.env.CAPTURE_OUT || (stateCensus
  ? 'tools/capture/out/control-states' : '.test-scratch/src/tests/evidence/control-floating-a/after')))
const before = process.env.CAPTURE_BEFORE === '1'
async function closeHome(page) {
  const home = page.getByTestId('ui2-start-window')
  try { await home.waitFor({state:'visible',timeout:10000}) } catch { return }
  await home.locator('[data-kit-close]').click()
}
fs.mkdirSync(runEvidencePath(out), { recursive:true })
const previous = process.env.CAPTURE_INTERACTIONS_ONLY === '1' && fs.existsSync(path.join(out,'captures.json'))
  ? JSON.parse(fs.readFileSync(fixturePath(path.join(out,'captures.json')),'utf8')).records.filter(r=>!r.name.includes('expanded')) : []
const records = [...previous], interactions = [], errors = []
if (process.env.CAPTURE_INTERACTIONS === '1') fs.rmSync(runEvidencePath(path.join(out,'interactions.json')),{force:true})
const sourcePaths = ['src/ui2/control/ControlRunLayout.tsx','src/ui2/control/control.css',
  ...(!before ? ['src/ui2/control/controlFloating.css'] : []),
  'src/components/machine/ControlPage.tsx','src/components/machine/ControlTransportBar.tsx',
  'src/components/machine/JogPanel.tsx','src/components/machine/JogReadoutParts.tsx',
  'src/components/machine/ProgramPreview.tsx','src/ui2/control/PreviewViewControls.tsx']
// --states records the requested matrix; --assert also fails on any overlap or off-grid gap.
if (stateCensus) {
  await runControlStateCensus({repoRoot,out,asserting:process.argv.includes('--assert')})
} else await withViteCaptureServer({ port:Number(process.env.CAPTURE_PORT || 5193), repoRoot, timeoutMs:300000 }, async ({baseUrl}) => {
  const browser = await chromium.launch({headless:true,args:CHROMIUM_CAPTURE_ARGS})
  try {
    const page = await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1})
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(baseUrl)
    await page.waitForFunction(() => !!window.__camStore)
    await dismissMachineModal(page)
    // Main Home now opens on a fresh profile; dismiss it through its real close action.
    await closeHome(page)
    await page.evaluate(async () => {
      const {useUiPrefs} = await import('/src/store/uiPrefs.ts')
      useUiPrefs.getState().setUiColorMode('dark')
    })
    await page.getByTestId('ui2-tab-control').click()
    if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
    await page.getByTestId('control-kind-select').selectOption('simulator')
    await page.getByTestId('control-connect').click()
    await page.getByTestId('control-disconnect').waitFor()
    if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
    await page.getByTestId('control-home').click()
    await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({timeout:60000})
    await page.getByTestId('control-file-input').setInputFiles(path.join(repoRoot,'examples/gcode/02-toe-clamps-uccnc.nc'))
    const measure = () => page.evaluate(async () => {
      const box = el => { if (!el) return null; const r=el.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom} }
      const q = s => document.querySelector(s)
      const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
      const hit = el => { const r=el.getBoundingClientRect(); return [[.15,.15],[.5,.5],[.85,.85]].every(([x,y])=>{const h=document.elementFromPoint(r.x+r.width*x,r.y+r.height*y); return h===el||el.contains(h)}) }
      const {useMachineControl}=await import('/src/store/machineControlStore.ts')
      const {getMachineController}=await import('/src/lib/machine/machineSession.ts')
      const s=useMachineControl.getState()
      return {viewport:{width:innerWidth,height:innerHeight},connection:s.connectionPhase,kind:s.connectionKind,program:s.programName,staged:s.stagedProgram!==null,homed:getMachineController().homedThisSession(),
        canvas:box(q('.control-preview-wrap canvas')),root:box(q('[data-testid="ui2-control-run"]')),
        columns:Object.fromEntries(['left','centre','right'].map(id=>[id,box(q(`[data-testid="ui2-control-col-${id}"]`))])),
        panels:[...document.querySelectorAll('[data-module]')].filter(visible).map(el=>({id:el.dataset.module,box:box(el)})),
        furniture:Object.fromEntries(['.control-program-source','.control-gcode-list','.control-console-panel','.control-transport','.ui2-control-preview-cube','.ui2-control-layer-row','.ui2-control-preview-rail'].map(sel=>[sel,box(q(sel))])),
        stop:box(q('[data-testid="control-estop"]')),stopCount:document.querySelectorAll('[data-testid="control-estop"]').length,stopUncovered:hit(q('[data-testid="control-estop"]')),
        cubeUncovered:hit(q('[data-testid="control-preview-cube"]')),overflow:document.documentElement.scrollWidth>innerWidth,
        gap:getComputedStyle(q('[data-testid="ui2-control-run"]')).getPropertyValue('--control-panel-gap').trim(),
        notes:box(q('.ui2-control-preview-notes')),
        showUncovered:hit(q('[data-testid="control-preview-show"]')),
        leftScroll:box(q('.control-col-left .ui2-control-col-scroll')),
        headers:[...document.querySelectorAll('.control-col-left .panel-header, [data-module="jog"] .panel-header')].map(el=>({
          module:el.closest('[data-module]')?.dataset.module,box:box(el),sticky:getComputedStyle(el).position==='sticky'})),
        jogParts:[...document.querySelectorAll('.control-jog-readout-part')].map(box),
        droFonts:[...document.querySelectorAll('.control-dro-row input')].filter(visible).map(el=>({id:el.dataset.testid,font:parseFloat(getComputedStyle(el).fontSize),clipped:el.scrollWidth>el.clientWidth+1}))}
    })
    const capture = async name => {
      await page.mouse.move(1,1)
      await page.waitForTimeout(1000)
      const m = await measure()
      m.geometry = await page.evaluate(controlFloatingGeometry)
      fs.writeFileSync(runEvidencePath(path.join(out,'latest-geometry.json')),JSON.stringify({name,...m.geometry},null,2)+'\n')
      assert.equal(m.stopCount,1); assert.equal(m.stopUncovered,true,`${name}: stop covered`)
      assert.equal(m.connection,'connected'); assert.equal(m.kind,'simulator'); assert.equal(m.staged,true); assert.equal(m.homed,true)
      assert.equal(m.overflow,false)
      if (!before) {
        assert.ok(m.canvas.width >= m.viewport.width - 2, `${name}: canvas width ${m.canvas.width}`)
        assert.ok(m.canvas.height >= m.root.height, `${name}: canvas height ${m.canvas.height}`)
        assert.equal(m.cubeUncovered,true, `${name}: cube covered`)
        const consoleBox=m.furniture['.control-console-panel']
        assert.ok(consoleBox.x>=-1 && consoleBox.right<=m.viewport.width+1,`${name}: console extends outside window`)
      }
      if (process.env.CAPTURE_FIX_CHECKS === '1') {
        const near=(a,b)=>assert.ok(Math.abs(a-b)<=1,`${name}: ${a} != ${b}`)
        for (const id of ['control-preview-cube-holder','control-preview-show','control-preview-rail']) {
          assert.ok(m.geometry.surfaces.some(s=>s.id===id),`${name}: missing measured surface ${id}`)
        }
        for (const cls of ['control-program-source','control-transport']) {
          assert.ok(m.geometry.surfaces.some(s=>s.id.includes(cls)),`${name}: missing measured panel ${cls}`)
        }
        assert.deepEqual(m.geometry.collisions,[],`${name}: overlapping panels/chips`)
        for (const g of m.geometry.gaps) assert.equal(g.pass,true,`${name}: ${g.id} = ${g.screenPx}`)
        assert.equal(m.geometry.topStockReadoutAbsent,true,`${name}: obsolete top stock chip`)
        for (const height of m.geometry.chipHeights) near(height,m.geometry.chipHeights[0])
        if (m.viewport.width===1920) {
          near(m.jogParts[0].y,m.jogParts[1].y)
          near(m.headers.find(h=>h.module==='jog').box.height,m.headers.find(h=>h.module==='machine').box.height)
        }
        for (const h of m.headers.filter(h=>h.module!=='jog')) {
          if(h.box.bottom>m.leftScroll.y && h.box.y<m.leftScroll.bottom) {
            assert.ok(h.box.y>=m.leftScroll.y-1,`${name}: sliced ${h.module} header`)
          }
        }
      }
      const outputPath=path.join(out,`${name}.png`)
      fs.rmSync(runEvidencePath(outputPath),{force:true})
      const shot=await captureProvenancedScreenshot({page,outputPath,repoRoot,sourcePaths,screenshotOptions:{animations:'disabled'},provenance:async()=>true})
      records.push({name,...m,screenshotSha256:shot.hash,source:shot.sourceProvenance})
      fs.writeFileSync(runEvidencePath(path.join(out,'captures.json')),JSON.stringify({records,interactions,errors},null,2)+'\n')
      console.log(name,JSON.stringify({canvas:m.canvas,stop:m.stop,cube:m.furniture['.ui2-control-preview-cube'],cubeUncovered:m.cubeUncovered}))
    }
    if (process.env.CAPTURE_STOCK_CHECKS === '1') {
      const checks = []
      for (const [width,height] of [[1920,1080],[1024,600],[3840,2160]]) {
        await page.setViewportSize({width,height})
        await page.waitForTimeout(300)
        // Owner 11-09 9:01 AM CT: this plain-file fixture has no stock; Show
        // keeps the row grey and explains it. Present-stock toggling is covered
        // by control-top-clean-r3.mjs and controlLayers.wo3298.test.tsx.
        const show=page.getByTestId('control-preview-show')
        if (await show.getAttribute('data-open')!=='true') await show.locator('.kit-showcard-header').click()
        const row=show.locator('[data-row="intendedStock"]')
        const toggle=row.locator('input')
        assert.equal(await toggle.getAttribute('aria-disabled'),'true')
        assert.equal(await toggle.isChecked(),false)
        await row.locator('.kit-toggle-label').click()
        assert.equal(await toggle.isChecked(),false)
        assert.ok(await row.locator('[role="tooltip"]').textContent())
        assert.equal(await page.getByTestId('program-preview-intended-stock').count(),0)
        const geometry=await page.evaluate(controlFloatingGeometry)
        assert.deepEqual(geometry.collisions,[],`${width}: Show overlaps a panel`)
        for (const gap of geometry.gaps) assert.equal(gap.pass,true,`${width}: ${gap.id}`)
        checks.push({width,height,intendedStockDisabled:true,collisions:geometry.collisions})
        await show.locator('.kit-showcard-header').click()
      }
      assert.deepEqual(errors,[])
      fs.writeFileSync(runEvidencePath(path.join(out,'stock-checks.json')),JSON.stringify({checks,errors},null,2)+'\n')
      return
    }
    if (process.env.CAPTURE_INTERACTIONS_ONLY !== '1') for (const [width,height] of [[1920,1080],[1024,600],[3840,2160]]) {
      await page.setViewportSize({width,height})
      await capture(`${width}x${height}-dark`)
    }
    if (process.env.CAPTURE_INTERACTIONS === '1') {
      await page.setViewportSize({width:1920,height:1080})
      await page.waitForTimeout(700)
      const census = () => page.evaluate(() => Object.fromEntries(
        [...document.querySelectorAll('[data-module]')].map(el => [el.dataset.module,
          [...el.querySelectorAll('button,input,select,[role="separator"]')].map(c => ({
            tag:c.tagName,id:c.dataset.testid || null,label:c.getAttribute('aria-label'),type:c.getAttribute('type')
          }))])))
      const initialControls = await census()
      const persistClicks = () => fs.writeFileSync(runEvidencePath(path.join(out,'interactions.json')),JSON.stringify({before,interactions,errors},null,2)+'\n')
      for (const [card,toggle] of Object.entries({machine:'control-machine-toggle',position:'control-position-toggle',offsets:'control-offsets-fold',tool:'control-tool-toggle',jog:'control-jog-toggle',overrides:'control-overrides-toggle',spindle:'control-spindle-toggle',macros:'control-macros-toggle',console:'control-console-toggle'})) {
        const button = page.getByTestId(toggle)
        await button.scrollIntoViewIfNeeded()
        const headerBefore = await button.getAttribute('aria-label')
        const panel = card === 'console' ? page.locator('.control-console-panel') : page.getByTestId(`ui2-control-module-${card}`)
        const firstHeight = (await panel.boundingBox()).height
        await button.click()
        await page.waitForTimeout(150)
        const nextHeight = (await panel.boundingBox()).height
        const headerAfter = await button.getAttribute('aria-label')
        assert.notEqual(headerBefore,headerAfter,`${card}: fold action did not change`)
        assert.ok(Math.abs(firstHeight-nextHeight)>2,`${card}: fold did not change height`)
        await button.click()
        interactions.push({card,foldClick:true,restored:true,firstHeight,nextHeight,headerBefore,headerAfter})
        persistClicks()
      }
      // Every retained fold still exposes exactly the original controls afterward.
      assert.deepEqual(await census(),initialControls)
      interactions.push({controlCensus:initialControls})
      for (const [id,delta] of [['left',40],['right',-40],['gcode',-40]]) {
        const handle=page.getByTestId(`ui2-control-width-${id}`)
        const start=Number(await handle.getAttribute('aria-valuenow'))
        const r=await handle.boundingBox()
        await page.mouse.move(r.x+r.width/2,r.y+100)
        await page.mouse.down(); await page.mouse.move(r.x+r.width/2+delta,r.y+100,{steps:8}); await page.mouse.up()
        const end=Number(await handle.getAttribute('aria-valuenow'))
        assert.ok(end>start,`${id}: edge drag failed ${start} -> ${end}`)
        interactions.push({card:id,edgeDrag:true,start,end}); persistClicks()
      }
      // Exercise controls without requesting motion: job load/connect/home were real clicks above.
      await page.getByTestId('control-offsets-show-all').click()
      assert.equal(await page.getByTestId('control-offsets-table').locator('.control-offsets-row').count()>1,true)
      await page.getByTestId('control-tool-toggle').scrollIntoViewIfNeeded()
      if (await page.getByTestId('control-tool-toggle').getAttribute('aria-expanded')==='false') await page.getByTestId('control-tool-toggle').click()
      const expanded=await measure()
      if (!before) assert.equal(expanded.cubeUncovered,true,'expanded offsets/tool cover cube')
      await capture('1920x1080-expanded-offsets-tool')
      await page.setViewportSize({width:3840,height:2160})
      await capture('3840x2160-expanded-offsets-tool')
      await page.setViewportSize({width:1920,height:1080})
      await page.getByTestId('control-offsets-show-active').click()
      await page.getByTestId('control-jog-step-10').click()
      assert.equal(await page.getByTestId('control-jog-step-10').getAttribute('aria-pressed'),'true')
      await page.getByTestId('control-jog-step-1').click()
      await page.getByTestId('control-ovr-rapid-25').click()
      await page.getByTestId('control-ovr-rapid-100').click()
      await page.getByTestId('control-spindle-off').click()
      await page.getByTestId('control-tool-glance-change').click()
      await page.getByTestId('control-view-main').click()
      if (!await page.getByTestId('control-mdi-input').isVisible()) await page.getByTestId('control-console-toggle').click()
      await page.getByTestId('control-mdi-input').fill('G90')
      await page.getByTestId('control-mdi-input').press('Enter')
      await page.waitForTimeout(300)
      await page.getByTestId('control-estop').click()
      await page.waitForFunction(()=>document.querySelector('[data-testid="control-estop"]')?.getAttribute('data-estop-mode')==='clear')
      assert.equal(await page.getByTestId('control-cyclestart').isDisabled(),true)
      await page.getByTestId('control-estop').click()
      await page.waitForFunction(()=>document.querySelector('[data-testid="control-estop"]')?.getAttribute('data-estop-mode')==='estop')
      interactions.push({card:'controls',offsetsAll:true,toolTable:true,jogStep:true,rapidOverride:true,spindleOff:true,mdi:true,stopClear:true,startLockedWhileStopped:true})
      await page.getByTestId('layout-menu-arrange').click()
      await page.getByTestId('ui2-control-arrange-window').waitFor({state:'visible'})
      await page.getByTestId('layout-menu-arrange').click()
      interactions.push({card:'arrange',window:true})
      await page.setViewportSize({width:1024,height:600})
      await page.waitForTimeout(500)
      // Every secondary card remains reachable on a small display; nothing is unmounted.
      const tabs=page.getByTestId('ui2-control-stack-tabs-right')
      for (const label of ['Overrides','Spindle','Macros','Jog']) {
        await tabs.getByRole('radio',{name:label,exact:true}).click()
      }
      await page.getByTestId('ui2-control-gcode-toggle').click()
      await page.locator('.control-gcode-list').waitFor({state:'visible'})
      if (!before) assert.equal((await measure()).cubeUncovered,true,'listing drawer covers cube')
      await page.getByTestId('ui2-control-gcode-toggle').click()
      const compactConsole=page.getByTestId('control-console-toggle')
      if (!await page.getByTestId('control-mdi-input').isVisible()) await compactConsole.click()
      await page.getByTestId('control-mdi-input').waitFor({state:'visible'})
      await compactConsole.click()
      assert.equal(await page.getByTestId('control-mdi-input').isVisible(),false)
      await compactConsole.click()
      await page.getByTestId('control-mdi-input').waitFor({state:'visible'})
      if (!await page.getByTestId('control-offsets-table').count()) await page.getByTestId('control-offsets-fold').click()
      await page.getByTestId('control-offsets-show-all').click()
      if (await page.getByTestId('control-tool-toggle').getAttribute('aria-expanded')==='false') await page.getByTestId('control-tool-toggle').click()
      await page.getByTestId('control-tool-glance').scrollIntoViewIfNeeded()
      await capture('1024x600-expanded-offsets-tool')
      interactions.push({card:'compact',tabs:true,listingDrawer:true,consoleFold:true,mdiReachable:true,expandedOffsetsAndTool:true})
      persistClicks()
      await page.setViewportSize({width:1920,height:1080})
      await page.waitForTimeout(500)
      // Persisted width and right-card folds survive an actual reload.
      const savedWidths=await page.evaluate(async()=>{
        const {useControlRunWidths}=await import('/src/store/slices/control.ts')
        return useControlRunWidths.getState().machines
      })
      const persistedCards=['position','jog','overrides','spindle','macros']
      for (const id of persistedCards) await page.getByTestId(`control-${id}-toggle`).click()
      const savedFolds=await page.evaluate(async()=>{
        const {useUiPrefs}=await import('/src/store/uiPrefs.ts')
        return useUiPrefs.getState().collapsedPropsGroups
      })
      await page.waitForTimeout(1500)
      await page.reload()
      await closeHome(page)
      await page.getByTestId('ui2-tab-control').click()
      const restoredWidths=await page.evaluate(async()=>{
        const {useControlRunWidths}=await import('/src/store/slices/control.ts')
        return useControlRunWidths.getState().machines
      })
      assert.deepEqual(restoredWidths,savedWidths)
      const restoredFolds=await page.evaluate(async()=>{
        const {useUiPrefs}=await import('/src/store/uiPrefs.ts')
        return useUiPrefs.getState().collapsedPropsGroups
      })
      assert.deepEqual(restoredFolds,savedFolds)
      await page.getByTestId('control-ovr-collapsed-values').waitFor({state:'attached'})
      assert.equal(await page.getByTestId('ui2-control-module-overrides').locator('.panel-body').count(),0)
      interactions.push({card:'preferences',reload:true,widths:savedWidths,folds:savedFolds,persistedCards})
      fs.writeFileSync(runEvidencePath(path.join(out,'interactions.json')),JSON.stringify({before,completed:true,interactions,errors},null,2)+'\n')
    }
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
})
