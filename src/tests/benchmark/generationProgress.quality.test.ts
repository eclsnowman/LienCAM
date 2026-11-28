// A control of the real store -> progress-card bridge. CAM motion is verified
// separately through browser Generate; this test stresses display notifications.
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { useCamStore } from '../../store'
import { installStoreJobs, resetStoreJobs } from '../../ui2/jobs/storeJobs'
import { resetGenerationRun } from '../../ui2/toolpath/generationRun'
import { longJobs, resetLongJobs, subscribeLongJobs } from '../../lib/jobs/longJobs'
import type { Setup } from '../../types'
const before=useCamStore.getState()
afterEach(()=>{useCamStore.setState(before);resetStoreJobs();resetLongJobs();resetGenerationRun();vi.unstubAllGlobals()})
it('coalesces a Generate progress burst to one frame and never revives a completed job',()=>{
  const frames:FrameRequestCallback[]=[]
  vi.stubGlobal('requestAnimationFrame',(fn:FrameRequestCallback)=>{frames.push(fn);return frames.length})
  vi.stubGlobal('cancelAnimationFrame',()=>{})
  const template=JSON.parse(readFileSync('Example Projects/Full Suite.camproject','utf8')).setups[0] as Setup
  installStoreJobs()
  const write=(running:boolean,progress:number)=>{
    const project=useCamStore.getState().project
    useCamStore.setState({project:{...project,setups:[{...template,operations:[{...template.operations[0],status:running?'computing':'ready',progress}]}]},toolpathBatch:null})
  }
  write(true,0)
  let notifications=0
  const stop=subscribeLongJobs(()=>notifications++)
  try {
    for(let i=1;i<=200;i++)write(true,i/1000)
    expect(notifications).toBe(0)
    expect(frames).toHaveLength(1)
    frames.shift()!(0)
    expect(notifications).toBe(1)
    expect(longJobs()[0].progress).toBe(.2)
    write(true,.3)
    write(false,1)
    frames.shift()!(0)
    expect(longJobs()).toHaveLength(0)
  } finally {stop()}
})
