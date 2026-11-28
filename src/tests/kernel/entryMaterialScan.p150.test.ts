// P1-50: the finish linker's entry material scan skips a point only when roofExceeds proves (false) that nothing
// standing under it rises above the top already found. A point with no standing stock under it (roofExceeds
// undefined) is read in full, as before, so the entry Z is the full scan's, whatever the point order.
import {expect,it} from 'vitest'
import {AUTOMATIC_ENTRY_PATHS} from '../../kernel/notices/entryReport'
import '../../lib/cam/rasterLinkRuntime'
import type {IrMove} from '../../kernel/linking/ir'
import {linkFinishProgram} from '../../kernel/linking/linkProgram'
import {installLinkRuntime,linkRuntime} from '../../kernel/linking/runtime'

const bounds={minX:0,minY:0,minZ:0,maxX:20,maxY:20,maxZ:5}

function link(entry:{x:number;y:number;z:number}[]) {
  const program:IrMove[]=[{t:'rapid',role:'rapid',x:5,y:5,z:9},{t:'feed',role:'stepover',x:8,y:5,z:2},
    {t:'feed',role:'lead_in',x:9,y:5,z:1.5},{t:'feed',role:'lead_in',x:8,y:5,z:1},
    {t:'feed',role:'cut',x:9,y:5,z:1},{t:'feed',role:'cut',x:8,y:5,z:1},{t:'rapid',role:'rapid',x:8,y:5,z:9}]
  AUTOMATIC_ENTRY_PATHS.set(program[1],{points:entry,tanAngle:Math.tan(3*Math.PI/180)})
  return linkFinishProgram(program,{clearanceZ:9,retractZ:9,feedZ:8,materialTopZ:5},{kind:'flat',diameter:2},
    {stockBounds:bounds,proofResolutionMm:0.1,motion:{rapidRate:1000,feedRate:100,plungeRate:100}},undefined,()=>{})
}

function fullScan<T>(run:()=>T):T {
  const runtime=linkRuntime()
  installLinkRuntime({...runtime,roofExceeds:undefined})
  try { return run() } finally { installLinkRuntime(runtime) }
}

it('gives the full scan\'s entry when a later entry point has no standing stock under it',()=>{
  // Stock under the first points; x 40 is well outside the stock field (more than the grown radius away).
  const entry=[{x:8,y:5,z:2},{x:9,y:5,z:2},{x:40,y:5,z:2},{x:9,y:6,z:2},{x:8,y:5,z:2}]
  const runtime=linkRuntime()
  expect(runtime.roofExceeds?.(runtime.stock({stockBounds:bounds,proofResolutionMm:0.1},{kind:'flat',diameter:2})!,
    {x0:40,y0:5,z0:2,x1:40,y1:5,z1:2},2.22,0,5)).toBeUndefined()
  expect(link(entry)).toEqual(fullScan(()=>link(entry)))
})

it('gives the full scan\'s entry when every entry point has stock under it',()=>{
  const entry=[{x:8,y:5,z:2},{x:9,y:5,z:2},{x:9,y:6,z:2},{x:8,y:6,z:2},{x:8,y:5,z:2}]
  expect(link(entry)).toEqual(fullScan(()=>link(entry)))
})
