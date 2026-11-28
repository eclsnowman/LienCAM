import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Owner 2026-11-10: prove the approved plain 1.5 px policy in the production New UI.
// Scene setup is shared with the ladder. No material or render overrides are used here.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { runCaptureHarness } from './lib/harness.mjs'
import { prepareSketchClarityScene, setSketchClarityPhase } from './lib/sketch-clarity-scene.mjs'

const outDir = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/sketch-1p5'))
function facts() {
  const h = window.__solidsWorkbenchHooks
  let root = h.getBodyPresentationIdentity('contrast-chamfer').mesh
  while (root.parent) root = root.parent
  const curves = [], guides = []
  root.traverse(n => {
    if (n.isLine2 && (n.name.startsWith('contrast-') || n.name === '__sketch_tool_preview__')) {
      curves.push({name:n.name, colour:'#'+n.material.color.getHexString(), width:n.material.linewidth,
        opacity:n.material.opacity, depthTest:n.material.depthTest, depthWrite:n.material.depthWrite,
        worldUnits:n.material.worldUnits, renderOrder:n.renderOrder, groupOrder:n.parent.renderOrder})
    }
    if (n.isLine && (n.parent?.name === 'workbench-sketch-grid' || /axis.*[xy]/i.test(n.name))) {
      guides.push({name:n.name, faceGrid:n.parent?.name==='workbench-sketch-grid', opacity:n.material.opacity, depthWrite:n.material.depthWrite})
    }
  })
  const canvas = document.querySelector('[data-testid="solids-workbench-canvas"] canvas') ?? document.querySelector('[data-testid="solids-workbench-canvas"]')
  const gl = canvas.getContext('webgl2'), ext = gl.getExtension('WEBGL_debug_renderer_info')
  return {curves,guides, renderer:ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    active:window.__sketchSessionStore.getState().active, dpr:devicePixelRatio}
}
const result = await runCaptureHarness({port:5199,outDir,viewport:{width:1600,height:1000},timeoutMs:300000,
  projectFile:path.resolve('examples/01-fixture-plate/fixture-plate.camproject'),
}, async ({page,capture}) => {
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(2000)
  const clientPoint = await prepareSketchClarityScene(page), records=[]
  for (const [colour,hex] of Object.entries({blue:'#8ab4cc',red:'#c85151'})) {
    await page.evaluate(async hex => {
      const {modelPort}=await import('/src/ui2/model/modelPort.ts')
      modelPort().actions.setBodyColor('contrast-chamfer',hex)
    },hex)
    for (const phase of ['finished','step2']) {
      await setSketchClarityPhase(page,phase,clientPoint)
      const center=await clientPoint({x:50,y:-25,z:14})
      const clip={x:Math.round(center.x)-110,y:Math.round(center.y)-110,width:220,height:220}
      const f=await page.evaluate(facts)
      assert.equal(f.dpr,1)
      assert.equal(f.curves.length,2)
      assert.ok(f.curves.every(n=>n.width===1.5&&n.opacity===1&&!n.depthTest&&!n.depthWrite&&!n.worldUnits))
      assert.ok(f.guides.some(n=>n.faceGrid)&&f.guides.filter(n=>n.faceGrid).every(n=>n.opacity===.08&&!n.depthWrite))
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>{
        document.querySelector('[data-testid="solids-workbench-canvas"]').dispatchEvent(new Event('liencam:capture-preview'))
        requestAnimationFrame(resolve)
      })))
      const name=`app-${colour}-${phase}.png`
      await capture(name,{sourcePaths:['src','tools/capture/sketch-1p5.mjs','tools/capture/lib/sketch-clarity-scene.mjs'],
        provenance:async()=>f.active&&await page.locator('[data-ui2]').count()>0})
      records.push({name,colour,phase,clip,facts:f})
      console.log(name)
    }
  }
  await setSketchClarityPhase(page,'finished',clientPoint)
  await page.evaluate(async()=>{
    const {workbenchSketchDocumentPort:port}=await import('/src/components/model3d/workbench/workbenchSketchDocumentPort.ts')
    const {armTool}=await import('/src/lib/sketch/sketcher/toolController.ts')
    armTool('select')
    port.beginStep();port.append({entities:[],constraints:[{id:'contrast-fix-circle',kind:'fix',entityId:'contrast-circle'}]},[],{clearSelection:true})
  })
  await page.mouse.move(1480,780)
  await page.waitForTimeout(700)
  const f=await page.evaluate(facts)
  const palette=await page.evaluate(async()=>{
    const {SKETCH_COLORS}=await import('/src/lib/sketch/sketcher/sketchLayer.ts')
    return Object.fromEntries(['underDefined','fullyDefined','selected'].map(k=>[k,'#'+SKETCH_COLORS[k].toString(16).padStart(6,'0')]))
  })
  assert.equal(f.curves.find(n=>n.name==='contrast-circle').colour,palette.fullyDefined)
  assert.equal(f.curves.find(n=>n.name==='contrast-line').colour,palette.underDefined)
  await capture('app-definition-colours.png',{provenance:async()=>f.active&&await page.locator('[data-ui2]').count()>0})
  records.push({name:'app-definition-colours.png',palette,facts:f})
  await page.evaluate(async()=>{
    const {workbenchSketchDocumentPort:port}=await import('/src/components/model3d/workbench/workbenchSketchDocumentPort.ts')
    port.beginStep();port.append({entities:[],constraints:[{id:'contrast-fix-line',kind:'fix',entityId:'contrast-line'}]},[],{clearSelection:true})
  })
  await page.waitForTimeout(500)
  const defined=await page.evaluate(facts)
  assert.ok(defined.curves.every(n=>n.colour===palette.fullyDefined))
  await capture('app-fully-defined.png',{provenance:async()=>defined.active&&await page.locator('[data-ui2]').count()>0})
  records.push({name:'app-fully-defined.png',palette,facts:defined})
  return {productionRendering:true,records}
})
fs.writeFileSync(runEvidencePath(path.join(outDir,'capture-records.json')),JSON.stringify(result.value,null,2)+'\n')
console.log(result.resultPath)
