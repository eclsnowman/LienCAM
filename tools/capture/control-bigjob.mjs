import { runEvidencePath } from '../lib/evidence-paths.mjs'
// Headed, hardware-GPU measurement through the New UI and file picker.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { dismissMachineModal, closeHomeWindow } from './lib/harness.mjs'

const label = process.argv[2] || 'before'
const profiling = process.argv.includes('--profile')
const stopOnly = process.argv.includes('--stop-only')
const holdSamples = Number(process.argv.find(arg=>arg.startsWith('--hold-samples='))?.split('=')[1] || 1)
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/control-bigjob'))
fs.mkdirSync(runEvidencePath(out), { recursive: true })
const input = path.join(process.env.TEMP || out, 'control-bigjob-120658.nc')
const lines = ['G21 G90 G94', 'G1 X-1 Y-1 Z-1 F600']
// Dense serpentine in the negative travel quadrant. Spread the segments over
// the table instead of rasterizing 120k identical overlapping screen lines.
while (lines.length < 120657) {
  const n=lines.length-2, row=Math.floor(n/1000), col=n%1000
  const x=1+(row%2 ? 999-col : col)*0.09
  const y=1+row*0.09
  lines.push(`G1 X-${x.toFixed(3)} Y-${y.toFixed(3)} Z-1`)
}
lines.push('M30')
fs.writeFileSync(runEvidencePath(input), lines.join('\n'))
const inputSha256 = createHash('sha256').update(fs.readFileSync(input)).digest('hex')
const browser = await chromium.launch({ headless: false, args: ['--start-maximized'] })
let live = null
let setup = null
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  await page.exposeFunction('reportBigjob', sample => {
    live = sample
    fs.writeFileSync(runEvidencePath(path.join(out,`${label}-live.json`)), JSON.stringify({source:process.env.CAPTURE_SOURCE,inputSha256,...setup,...sample},null,2)+'\n')
  })
  page.setDefaultTimeout(60000)
  page.on('pageerror', e => console.log('PAGE ERROR', e.message))
  await page.goto(process.env.CAPTURE_URL || 'http://127.0.0.1:5197')
  await page.waitForFunction(() => !!window.__camStore)
  await dismissMachineModal(page)
  await closeHomeWindow(page)
  await page.getByTestId('ui2-tab-control').click()
  if (await page.getByTestId('control-machine-collapsed-values').count()) await page.getByTestId('control-machine-toggle').click()
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await page.getByTestId('control-disconnect').waitFor()
  if (/CLEAR/.test(await page.getByTestId('control-estop').innerText())) await page.getByTestId('control-estop').click()
  await page.getByTestId('control-home').click()
  await page.locator('[data-testid="control-homed-led"].control-led-ok').waitFor()
  await page.getByTestId('control-zero-all').click()
  await page.getByTestId('control-load-menu').click()
  const chooserEvent = page.waitForEvent('filechooser')
  await page.getByTestId('control-open-file').click()
  await (await chooserEvent).setFiles(input)
  await page.getByTestId('control-cyclestart').waitFor({state:'visible'})
  await page.waitForFunction(() => !document.querySelector('[data-testid="control-cyclestart"]').disabled, null, {timeout:120000})
  const cdp = await page.context().newCDPSession(page)
  if (profiling) {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.start')
  }
  setup = await page.evaluate(async () => {
    const {getMachineController} = window.__bigjobHooks ?? await import('/src/lib/machine/machineSession.ts')
    const ctrl = getMachineController()
    if (ctrl.connectionPhase() !== 'connected') throw new Error('Measurement hook is not the connected controller; restart Vite after source edits')
    const gl = document.createElement('canvas').getContext('webgl2')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    window.bigjob = { tasks: [], frames: [], receipts: [], clicks: {}, start: 0, memoryStart: performance.memory?.usedJSHeapSize }
    const m = window.bigjob
    document.addEventListener('click', e => {
      const id = e.target.closest('[data-testid]')?.dataset.testid
      if (id) m.clicks[id] = { event: e.timeStamp, dispatch: performance.now() }
    }, true)
    for (const name of ['feedHold', 'reset', 'stopJob']) {
      if (typeof ctrl[name] !== 'function') continue
      const original = ctrl[name].bind(ctrl)
      ctrl[name] = (...args) => {
        m.receipts.push({name, at:performance.now(), clicks:{...m.clicks}})
        return original(...args)
      }
    }
    new PerformanceObserver(list => m.tasks.push(...list.getEntries().map(e => ({start:e.startTime,ms:e.duration})))).observe({type:'longtask', buffered:false})
    function frame(now) { m.frames.push(now); requestAnimationFrame(frame) }
    requestAnimationFrame(frame)
    setInterval(() => {
      const now=performance.now(), frames=m.frames.filter(t=>t>=m.start)
      void window.reportBigjob({...m, frames:undefined, sampledAt:now,
        fps:frames.length/((now-m.start)/1000), memoryEnd:performance.memory?.usedJSHeapSize})
    },500)
    return { buildSource:window.__bigjobHooks?.source ?? null, gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null, browser:navigator.userAgent }
  })
  console.log('ready', setup)
  await page.getByTestId('control-cyclestart').click()
  await page.waitForFunction(async () => (window.__bigjobHooks ?? await import('/src/store/machineControlStore.ts')).useMachineControl.getState().job.phase === 'streaming')
  await page.evaluate(() => { window.bigjob.start = performance.now(); window.bigjob.memoryStart = performance.memory?.usedJSHeapSize })
  await page.waitForTimeout(15000)
  const runningShot = path.join(out,`${label}-running.jpg`)
  fs.rmSync(runEvidencePath(runningShot),{force:true})
  await page.screenshot({path:runEvidencePath(runningShot),type:'jpeg',quality:75})
  if (!stopOnly) {
    for (let sample=0; sample<holdSamples; sample++) {
      console.log('click hold', sample+1)
      await page.getByTestId('control-feedhold').click()
      await page.waitForTimeout(500)
      await page.getByTestId('control-cyclestart').click()
      await page.waitForTimeout(2000+sample*137)
    }
  }
  console.log('click stop')
  await page.getByTestId('control-stop-reset').click()
  await page.waitForTimeout(500)
  const result = await page.evaluate(() => {
    const m=window.bigjob, end=m.receipts.find(r=>r.name==='feedHold')?.at || performance.now()
    const frames=m.frames.filter(t=>t>=m.start && t<=end)
    const stop=m.receipts.find(r=>r.name==='stopJob'||r.name==='reset')?.at || end
    const tasks=m.tasks.filter(t=>t.start>=m.start && t.start<=stop)
    return { ...m, frames:undefined, allTasks:m.tasks, tasks, runningMs:end-m.start, fps:frames.length/((end-m.start)/1000), maxFrameGapMs:Math.max(0,...frames.slice(1).map((t,i)=>t-frames[i])), memoryEnd:performance.memory?.usedJSHeapSize }
  })
  if ((!stopOnly && !result.receipts.some(r=>r.name==='feedHold')) || !result.receipts.some(r=>r.name==='stopJob' || r.name==='reset')) throw new Error('Missing simulator receipt')
  const {profile} = profiling ? await cdp.send('Profiler.stop') : {profile:{nodes:[],samples:[]}}
  if (profiling) fs.writeFileSync(runEvidencePath(path.join(process.env.TEMP || out, `control-bigjob-${label}.cpuprofile`)), JSON.stringify(profile))
  const counts=new Map()
  for (const id of profile.samples || []) counts.set(id,(counts.get(id)||0)+1)
  const hot=profile.nodes.map(n=>({function:n.callFrame.functionName,url:n.callFrame.url,line:n.callFrame.lineNumber+1,samples:counts.get(n.id)||0})).sort((a,b)=>b.samples-a.samples).slice(0,25)
  const inclusive = new Map()
  const visit = node => {
    const total = (counts.get(node.id)||0)+(node.children||[]).reduce((sum,id)=>sum+visit(profile.nodes.find(n=>n.id===id)),0)
    const key = `${node.callFrame.functionName} ${node.callFrame.url}:${node.callFrame.lineNumber+1}`
    inclusive.set(key,(inclusive.get(key)||0)+total)
    return total
  }
  if (profiling) visit(profile.nodes[0])
  const stacks=[...inclusive].sort((a,b)=>b[1]-a[1]).slice(0,50)
  fs.writeFileSync(runEvidencePath(path.join(out,`${label}.json`)), JSON.stringify({source:process.env.CAPTURE_SOURCE,inputSha256,profiling,...setup,...result,hot,stacks},null,2)+'\n')
  const shot=path.join(out,`${label}.jpg`)
  fs.rmSync(runEvidencePath(shot),{force:true})
  await page.screenshot({path:runEvidencePath(shot),type:'jpeg',quality:75})
  console.log(JSON.stringify({fps:result.fps,maxLongTaskMs:Math.max(0,...result.tasks.map(t=>t.ms)),receipts:result.receipts,hot},null,2))
  if (process.argv.includes('--assert')) {
    for (const receipt of result.receipts) {
      const click = receipt.clicks[receipt.name === 'feedHold' ? 'control-feedhold' : 'control-stop-reset']
      assert.ok(receipt.at - click.event <= 100, `${receipt.name} exceeded 100 ms`)
    }
    assert.ok(result.tasks.every(t=>t.ms<=200), 'Running long task exceeded 200 ms')
  }
} catch (error) {
  fs.writeFileSync(runEvidencePath(path.join(out,`${label}-failure.json`)), JSON.stringify({source:process.env.CAPTURE_SOURCE,...setup,error:String(error),lastSample:live},null,2)+'\n')
  throw error
} finally { await browser.close() }
