import '../../lib/cam/operationManifest'
import { describe, expect, it } from 'vitest'
import { linkRuntime } from '../../kernel/linking/runtime'
import { emittedLinkTimeMs, planNonCuttingLink } from '../../kernel/linking/nonCuttingLink'
import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../cam3d/stock'
import type { IrMove } from '../../cam3d/ir/types'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const from = { x: 0, y: 0, z: 0 }, to = { x: 10, y: 0, z: 0 }
const stockBox = { minX: -10, minY: -10, minZ: -2, maxX: 20, maxY: 10, maxZ: 5 }
const cutter = { kind: 'flat' as const, diameter: 2 }
const machine = { rapidRate: 6000, feedRate: 1000, plungeRate: 300, floorHopMm: 0.3, maxVelocityMmMin: { z: 500 } }
// LK10 (11-13): the shared pricer now plans acceleration. The policy tests
// below isolate route choice from it with a near-instant machine; the motion
// model itself is checked against the simulator in linkPriceMotion.test.ts.
const instant = { axisAccelerations: { x: 1e9, y: 1e9, z: 1e9 } }
const retract: IrMove[] = [
  { ...from, z: 10, t: 'rapid', role: 'rapid' }, { ...to, z: 10, t: 'rapid', role: 'rapid' },
  { ...to, z: 6, t: 'rapid', role: 'rapid' }, { ...to, t: 'feed', role: 'plunge' },
]
// Low-floor controls have actual earlier machining evidence. A box created
// directly at the final floor is raw stock and cannot certify a floor hop.
const machinedField=(box:typeof stockBox,cell:number)=>{
  // Keep the requested proof resolution for the routing control.
  const target=ZDexelField.fromBox(box,cell)
  const remaining={bounds:stockBox,nx:target.nx,ny:target.ny,resolutionMm:target.cell,topZ:target.top,bottomZ:box.minZ}
  return linkRuntime().stock({stockBounds:stockBox,remaining}) as ZDexelField
}
const run = (stock: ZDexelField) => planNonCuttingLink({ from, to, cutter, stock, retract, retractTravelCount: 3, clearanceZ: 10, machine })

describe('shared non-cutting link contract', () => {
  it('retains native Adaptive box-stock machining evidence through clones without inventing imported history', () => {
    const runtime=linkRuntime(),raw=ZDexelField.fromBox(stockBox,0.1),stock=raw.clone()
    const probe={x0:0,y0:0,z0:6,x1:10,y1:0,z1:6}
    expect(stock.originalBoxTopZ).toBe(stockBox.maxZ)
    expect(runtime.machinedSurface(stock,probe,4)).toBe(false)
    runtime.remove(stock,{...probe,z0:0,z1:0,x1:4},{kind:'flat',diameter:8})
    expect(runtime.machinedSurface(stock,probe,4)).toBe(false)
    runtime.remove(stock,{...probe,z0:0,z1:0},{kind:'flat',diameter:8})
    expect(runtime.machinedSurface(stock.clone(),probe,4)).toBe(true)
    expect(runtime.machinedSurface(raw,probe,4)).toBe(false)
    const imported=ZDexelField.fromColumnTops(stock,stock.top,stock.bottom[0])
    expect(imported.originalBoxTopZ).toBeUndefined()
    expect(runtime.machinedSurface(imported,probe,4)).toBe(false)
  })
  it.each([0.1,0.05])('requires complete preceding removal at %s mm, including deferred fields', cell => {
    const runtime=linkRuntime(),stock=runtime.stock({stockBounds:stockBox,proofResolutionMm:cell})!
    const probe={x0:0,y0:0,z0:6,x1:10,y1:0,z1:6}
    expect(runtime.machinedSurface(stock,probe,4)).toBe(false)
    runtime.remove(stock,{...probe,z0:0,z1:0,x1:4},{kind:'flat',diameter:8})
    expect(runtime.machinedSurface(stock,probe,4)).toBe(false)
    runtime.remove(stock,{...probe,z0:0,z1:0},{kind:'flat',diameter:8})
    expect(runtime.machinedSurface(stock,probe,4)).toBe(true)
  })
  it('prices the emitted lead-in at its actual resolved override', () => {
    const facts={...machine,maxVelocityMmMin:undefined,feeds:{feedRate:1000,plungeRate:300,rampRate:200,
      leadInRate:100,leadOutRate:400,fastTraverseRate:6000,finishRate:500}}
    // 10 mm at the 100 mm/min lead-in rate, plus the trapezoid's v/a at 1000 mm/s^2.
    expect(emittedLinkTimeMs(from,[{...to,t:'feed',role:'lead_in'}],facts)).toBeCloseTo(6000+(100/60)/1000*1000)
  })
  it('rejects an unproved rapid descent even in a caller-supplied retract alternative', () => {
    expect(()=>planNonCuttingLink({from,to,cutter,retract,retractTravelCount:3,clearanceZ:10,machine}))
      .toThrow(/no stock proof/)
  })
  it('does not squeeze a full cutter through a corridor with less than one millimetre side gap', () => {
    const stock=machinedField({...stockBox,maxZ:-1},0.1)
    for(let j=0;j<stock.ny;j++)for(let i=0;i<stock.nx;i++) {
      const y=stock.originY+(j+0.5)*stock.cell
      if(Math.abs(y)>1.75)stock.top[j*stock.nx+i]=5
    }
    const result=run(stock)
    let a=from
    for(const b of result.moves) {
      if(a.x!==b.x||a.y!==b.y)expect(Math.min(a.z,b.z)).toBeGreaterThanOrEqual(5)
      a=b
    }
  })
  it('keeps a proved clear route at depth when floor hop is off', () => {
    const stock=machinedField({...stockBox,maxZ:-1},0.1)
    const result=planNonCuttingLink({from,to,cutter,stock,retract,retractTravelCount:3,clearanceZ:10,machine:{...machine,floorHopMm:0}})
    expect(result.kind).toBe('stay-down')
    expect(result.moves.every(m=>m.z===0)).toBe(true)
  })
  it('prefers a clear floor hop within ten percent, but retracts when slow Z makes it slower', () => {
    const stock=machinedField({...stockBox,maxZ:-1},0.1)
    const short: IrMove[]=[{...from,z:0.1,t:'rapid',role:'rapid'},
      {...to,z:0.1,t:'rapid',role:'rapid'},{...to,t:'feed',role:'plunge'}]
    const input={from,to,cutter,stock,retract:short,retractTravelCount:2,clearanceZ:10}
    const near=planNonCuttingLink({...input,machine:{...machine,motion:instant,plungeRate:6000,maxVelocityMmMin:{z:6000}}})
    expect(near.kind).toBe('floor-hop')
    expect(near.alternativeTimeMs).toBeGreaterThan(near.retractTimeMs)
    expect(near.alternativeTimeMs).toBeLessThanOrEqual(near.retractTimeMs*1.1)
    const slow=planNonCuttingLink({...input,machine:{...machine,motion:instant,plungeRate:6000,maxVelocityMmMin:{z:1000}}})
    expect(slow.kind).toBe('retract')
    expect(slow.emittedTimeMs).toBe(emittedLinkTimeMs(from,slow.moves,{...machine,motion:instant,plungeRate:6000,maxVelocityMmMin:{z:1000}}))
  })
  it('prices a raised family route as a hop instead of giving it stay-down priority (P1 D17)', () => {
    // TOOLPATH-SPEC L1/L5: a clearance candidate cannot outrank a faster low hop.
    const stock=machinedField({...stockBox,maxZ:-1},0.1)
    const result=planNonCuttingLink({from,to,cutter,stock,retract,retractTravelCount:3,clearanceZ:10,machine,
      candidates:[{moves:retract.slice(0,3),resumeEntryAt:3}]})
    expect(Math.max(...result.moves.map(m=>m.z))).toBeCloseTo(machine.floorHopMm)
    expect(result.kind).toBe('floor-hop')
    let a=from
    for(const b of result.moves) {
      expect(maxTraverseIntrusion(stock,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},cutter).intrusionMm).toBeLessThanOrEqual(0)
      a=b
    }
  })
  it('keeps stay-down priority for a route that rises only to its planned arrival standoff (P1 knob lifts)', () => {
    // #923 demoted any vertex above the departure; a 0.05 mm descent standoff is not a roof.
    const stock=machinedField({...stockBox,maxZ:-1},0.1)
    const arrival={...to,z:0.05}
    const standoff: IrMove[]=[{...from,z:10,t:'rapid',role:'rapid'},{...to,z:10,t:'rapid',role:'rapid'},
      {...arrival,t:'rapid',role:'rapid'},{...to,t:'feed',role:'plunge'}]
    const around: IrMove[]=[{x:0,y:5,z:0.05,t:'rapid',role:'rapid'},{x:10,y:5,z:0.05,t:'rapid',role:'rapid'},{...arrival,t:'rapid',role:'rapid'}]
    const result=planNonCuttingLink({from,to:arrival,cutter,stock,retract:standoff,retractTravelCount:3,clearanceZ:10,machine,
      candidates:[{moves:around,resumeEntryAt:3}]})
    expect(result.kind).toBe('stay-down')
    expect(Math.max(...result.moves.map(m=>m.z))).toBeCloseTo(0.05)
  })
  it('never raises a candidate floor hop above the resolved traverse ceiling', () => {
    const stock = machinedField({...stockBox,maxZ:-1},0.1)
    const short: IrMove[] = [{...from,z:0.1,t:'rapid',role:'rapid'},
      {...to,z:0.1,t:'rapid',role:'rapid'},{...to,t:'feed',role:'plunge'}]
    const result = planNonCuttingLink({from,to,cutter,stock,retract:short,retractTravelCount:2,
      clearanceZ:0.1,machine:{...machine,plungeRate:6000,maxVelocityMmMin:{z:6000}}})
    expect(result.kind).toBe('retract')
    expect(result.moves.every(m => m.z <= 0.1)).toBe(true)
  })
  it('never accepts the next pass as already cut', () => {
    const stock = ZDexelField.fromBox(stockBox, 0.1)
    removeSweep(stock, { x0: -8, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0 }, cutter)
    const result=run(stock)
    expect(result.moves.at(-1)!.z).toBeGreaterThan(stockBox.maxZ)
    expect(result.resumeEntryAt).toBeLessThan(retract.length)
    expect(result.moves.every(m=>m.role==='rapid'||m.role==='link')).toBe(true)
  })
  it('lands low on the existing entry ramp while leaving its fresh-stock tail cutting', () => {
    const stock=machinedField({...stockBox,maxZ:1},0.1)
    removeSweep(stock,{x0:-8,y0:0,z0:0,x1:0,y1:0,z1:0},cutter)
    const entry: IrMove[]=[retract[0],retract[1],retract[2],
      {...to,z:1.5,t:'feed',role:'lead_in'},{...to,t:'feed',role:'lead_in'}]
    const result=planNonCuttingLink({from,to,cutter,stock,retract:entry,retractTravelCount:3,clearanceZ:10,machine})
    expect(result.kind).toBe('floor-hop')
    expect(result.resumeEntryAt).toBe(4)
    expect(result.moves.at(-1)).toMatchObject({x:to.x,y:to.y,role:'rapid'})
    expect(result.moves.at(-1)!.z).toBeGreaterThan(1)
    expect(result.moves.at(-1)!.z).toBeLessThanOrEqual(1.5)
    expect(Math.max(...result.moves.map(m=>m.z))).toBeLessThan(2)
    expect(entry[result.resumeEntryAt].role).toBe('lead_in')
  })
  it('keeps a proved clear corridor low and prices the actual floor hop at the Z axis rate', () => {
    const stock = machinedField({ ...stockBox, maxZ: -1 }, 0.1)
    const result = run(stock)
    expect(result.kind).toBe('floor-hop')
    expect(result.moves.every(m => m.role === 'link' || m.role === 'rapid')).toBe(true)
    expect(result.emittedTimeMs).toBeLessThan(result.retractTimeMs)
    let a = from
    for (const b of result.moves) {
      expect(maxTraverseIntrusion(stock, {x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}, cutter).intrusionMm).toBeLessThanOrEqual(0.001)
      a = b
    }
  })
  it('prices proved rounded travel before discarding an over-budget sharp route', () => {
    const stock=machinedField({...stockBox,maxZ:-1},0.2)
    for(let j=0;j<stock.ny;j++)for(let i=0;i<stock.nx;i++) {
      const x=stock.originX+(i+0.5)*stock.cell,y=stock.originY+(j+0.5)*stock.cell
      if(x>4&&x<6&&Math.abs(y)<1)stock.top[j*stock.nx+i]=5
    }
    const input={from,to,cutter,stock,retract,retractTravelCount:3,clearanceZ:10,machine:{...machine,motion:instant}}
    const sharp=planNonCuttingLink(input)
    const rounded=planNonCuttingLink({...input,roundingToleranceMm:0.002})
    expect(rounded.alternativeTimeMs).toBeLessThan(sharp.alternativeTimeMs)
    const maximumTimeMs=(sharp.alternativeTimeMs+rounded.alternativeTimeMs)/2
    const result=planNonCuttingLink({...input,roundingToleranceMm:0.002,maximumTimeMs})
    expect(result.kind).toBe('floor-hop')
    expect(result.alternativeTimeMs).toBeLessThanOrEqual(maximumTimeMs)
    expect(result.emittedTimeMs).toBe(emittedLinkTimeMs(from,result.moves,input.machine))
    expect(result.alternativeTimeMs).toBeLessThanOrEqual(result.retractTimeMs*1.1)
    expect(planNonCuttingLink({...input,maximumTimeMs}).kind).toBe('retract')
    let previous=from
    for(const move of result.moves) {
      const envelope={kind:'flat' as const,diameter:cutter.diameter+2*(1+stock.cell*Math.SQRT1_2)}
      expect(maxTraverseIntrusion(stock,{x0:previous.x,y0:previous.y,z0:previous.z,
        x1:move.x,y1:move.y,z1:move.z},envelope).intrusionMm).toBeLessThanOrEqual(0.001)
      previous=move
    }
  })
  it('lands above local standing stock rather than feeding air from the authored plane', () => {
    const stock=machinedField({...stockBox,maxZ:1},0.1)
    const result=run(stock)
    expect(Math.max(...result.moves.map(m=>m.z))).toBeLessThan(2)
    expect(result.moves.at(-1)!.z).toBeGreaterThan(1)
    expect(Math.max(...result.moves.map(m=>m.z))).toBeCloseTo(1.301,6)
    expect(result.resumeEntryAt).toBe(3)
    expect(retract[result.resumeEntryAt].role).toBe('plunge')
  })
  it('routes around a standing island instead of automatically retracting', () => {
    const stock = machinedField({ ...stockBox, maxZ: -1 }, 0.2)
    for(let j=0;j<stock.ny;j++) for(let i=0;i<stock.nx;i++) {
      const x=stock.originX+(i+0.5)*stock.cell,y=stock.originY+(j+0.5)*stock.cell
      if(x>4&&x<6&&Math.abs(y)<1) stock.top[j*stock.nx+i]=5
    }
    const result=run(stock)
    expect(result.kind).toBe('floor-hop')
    expect(result.moves.some(m=>Math.abs(m.y)>2)).toBe(true)
    expect(Math.max(...result.moves.map(m=>m.z))).toBeLessThan(1)
    if(process.env.LINK_WRITE_DIAGNOSTIC==='1') {
      const cells: string[]=[]
      for(let j=0;j<stock.ny;j++)for(let i=0;i<stock.nx;i++)if(stock.top[j*stock.nx+i]>0.3) {
        cells.push(`<rect x="${stock.originX+i*stock.cell}" y="${stock.originY+j*stock.cell}" width="${stock.cell}" height="${stock.cell}"/>`)
      }
      const points=[from,...result.moves].map(p=>`${p.x},${p.y}`).join(' ')
      const field=`<g fill="#d55c4c">${cells.join('')}</g>`
      const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="420" viewBox="0 0 1000 420">
<rect width="1000" height="420" fill="#151c25"/><g fill="#e4ecf4" font-family="Arial" font-size="17">
<text x="25" y="30">Diagnostic control: production remaining-stock field at Z0.3</text>
<text x="25" y="60">Standing stock input</text><text x="525" y="60">Actual shared-contract route</text>
<text x="25" y="370">Red: standing stock. Cyan: emitted rapid centreline. Tool diameter 2 mm; side gap &gt;= 1 mm.</text>
<text x="25" y="400">Synthetic control, not an application screenshot. The routes are queried against production stock sweeps.</text></g>
<g transform="translate(100 180) scale(25 -25)">${field}</g>
<g transform="translate(600 180) scale(25 -25)">${field}
<polyline points="${points}" fill="none" stroke="#36c7db" stroke-opacity="0.16" stroke-width="${2*(2+stock.cell*Math.SQRT1_2)}" stroke-linejoin="round"/>
<polyline points="${points}" fill="none" stroke="#36c7db" stroke-width="0.1"/></g></svg>`
      writeFileSync(path.resolve('.test-scratch/src/tests/evidence/link-contract-raster/corridor-diagnostic.svg'),svg)
    }
  })
})

it('D12: rapids down over cleared stock before the original plunge and ramp, even with a raised flight', () => {
  const bounds = { minX: -5, minY: -5, minZ: -15, maxX: 15, maxY: 5, maxZ: 0 }
  const runtime = linkRuntime(), stock = runtime.stock({ stockBounds: bounds, proofResolutionMm: .1 })!
  // Earlier removal covers the complete cutter footprint; the next level is
  // still material. No removal from the requested plunge/ramp is credited.
  runtime.remove(stock, { x0: 0, y0: 0, z0: -9, x1: 10, y1: 0, z1: -9 }, { kind: 'flat', diameter: 6 })
  const start = { x: 0, y: 0, z: -9 }, end = { x: 11, y: 0, z: -11 }
  const entry: IrMove[] = [
    { x: 10, y: 0, z: -10, t: 'feed', role: 'plunge', f: 150 },
    { ...end, t: 'feed', role: 'ramp', f: 250 },
  ]
  const path: IrMove[] = [
    { ...start, z: 5, t: 'rapid', role: 'rapid' },
    { x: 10, y: 0, z: 5, t: 'rapid', role: 'rapid' }, ...entry,
  ]
  const result = planNonCuttingLink({ from: start, to: end, cutter, stock,
    retract: path, retractTravelCount: 2, clearanceZ: 5, retractZ: 5, minimumTravelZ: 5,
    machine: { rapidRate: 3000, feedRate: 800, plungeRate: 150, floorHopMm: .3 } })
  // H1/E1: a required high lateral flight does not require feeding its vertical
  // return through cleared air. The chosen route's own arrival (cleared floor
  // + floor hop + tolerance) already sits below the 0.5 mm descent, so it stands.
  expect(result.moves.at(-1)).toMatchObject({ x: 10, y: 0, t: 'rapid' })
  expect(result.moves.at(-1)!.z).toBeCloseTo(-8.699, 6)
  expect(path.slice(result.resumeEntryAt)).toEqual(entry)
  expect(result.alternativeTimeMs).toBeCloseTo(emittedLinkTimeMs(start,
    [...result.moves, ...entry], { rapidRate: 3000, feedRate: 800, plungeRate: 150, floorHopMm: .3 }))
})
