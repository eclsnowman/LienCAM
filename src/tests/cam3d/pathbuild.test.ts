// The old surface/corridor bite tests treated a stepover into fresh stock as
// clearance. This suite tests the shared contract through the production raster
// adapter. Family production replays separately challenge every emitted travel.
import { describe, expect, it, vi } from 'vitest'
import { buildLinkedPath, TRAVERSE_STANDOFF_MM, type LinkPolicy, type PathBuildHeights } from '../../cam3d/pathbuild'
import {ZDexelField} from '../../cam3d/stock'
import type { IrMove } from '../../cam3d/ir/types'

const heights: PathBuildHeights={clearanceZ:10,retractZ:3,feedZ:1}
const policy: LinkPolicy={stepover:2,cutterContactRadiusMm:3}
const pass=(y:number)=>new Float64Array([0,y,0,5,y,0,10,y,0])
const sample=async(xy:Float64Array)=>new Float64Array(xy.length/2)
const build=(passes:Float64Array[]=[pass(0),pass(2)],h=heights,p=policy)=>buildLinkedPath(passes,h,p,sample)
const cuts=(moves:IrMove[])=>moves.filter(m=>m.role==='cut').map(m=>[m.x,m.y,m.z])

describe('raster adapter to the non-cutting link contract',()=>{
  it('prices and emits fixed-height travel with the original Feed entry',async()=>{
    const h={clearanceZ:10,retractZ:6,feedZ:4,materialTopZ:-1}
    const moves=await build([pass(0),pass(2)],h,{...policy,cutter:{kind:'flat',diameter:6},linking:{minimumTravelZ:6,
      stockBounds:{minX:-10,minY:-10,minZ:-2,maxX:20,maxY:20,maxZ:-1},
      motion:{rapidRate:6000,feedRate:1000,plungeRate:300},
    }})
    for(let i=1;i<moves.length;i++) {
      const a=moves[i-1],b=moves[i]
      if(b.t==='rapid'&&(a.x!==b.x||a.y!==b.y))expect(Math.min(a.z,b.z)).toBeGreaterThanOrEqual(6)
      if(a.t==='rapid'&&b.t==='feed')expect(a.z).toBeGreaterThanOrEqual(4)
    }
  })
  it('preserves every cutting vertex in alternating pass order',async()=>{
    expect(cuts(await build())).toEqual([[5,0,0],[10,0,0],[5,2,0],[0,2,0]])
  })
  it('preserves authored direction when zigzag is off',async()=>{
    expect(cuts(await build(undefined,heights,{...policy,zigzag:false}))).toEqual([[5,0,0],[10,0,0],[5,2,0],[10,2,0]])
  })
  it('does not resample a nonuniform 3D pass',async()=>{
    const p=new Float64Array([0,0,0,0.125,0,0.25,2,0,0.5,10,0,0])
    expect(cuts(await build([p]))).toEqual([[0.125,0,0.25],[2,0,0.5],[10,0,0]])
  })
  it('is deterministic',async()=>{expect(await build()).toEqual(await build())})
  it('never emits a cutting-role stepover for a true reposition',async()=>{
    expect((await build()).some(m=>m.role==='stepover')).toBe(false)
  })
  it('unknown stock never permits a rapid descent below the authored safe plane',async()=>{
    expect((await build()).filter(m=>m.t==='rapid').every(m=>m.z>=heights.clearanceZ)).toBe(true)
  })
  it('unknown stock starts a cutting entry at the safe plane',async()=>{
    const moves=await build();const first=moves.findIndex(m=>m.t!=='rapid')
    expect(moves[first-1].z).toBe(heights.clearanceZ)
    expect(['lead_in','plunge']).toContain(moves[first].role)
  })
  // Owner 2026-11-13: a path below the ramp floor cannot choose Plunge.
  it('short passes never manufacture an automatic cutting plunge',async()=>{
    const moves=await build([new Float64Array([0,0,0,0.1,0,0])])
    expect(moves.some(m=>m.role==='plunge'||m.role==='cut')).toBe(false)
  })
  it('a shared endpoint continues without a reposition',async()=>{
    const moves=await build([pass(0),new Float64Array([10,0,0,15,0,0])],heights,{...policy,zigzag:false})
    const first=moves.findIndex(m=>m.role==='cut'&&m.x===10)
    expect(moves[first+1]).toMatchObject({t:'feed',role:'cut',x:15,y:0,z:0})
  })
  it('uses stock rather than the sampled finished part as clearance evidence',async()=>{
    const sampler=vi.fn(async()=>{throw new Error('a surface is not stock')})
    await buildLinkedPath([pass(0),pass(2)],heights,policy,sampler)
    expect(sampler).not.toHaveBeenCalled()
  })
  it.each([0.1,1,3,10])('does not allow a %s mm bite into unproved stock',async step=>{
    const moves=await build([pass(0),pass(step)],heights,{...policy,stepover:step})
    expect(moves.filter(m=>m.role==='stepover'||m.role==='link')).toEqual([])
    expect(moves.filter(m=>m.role==='plunge'||m.role==='lead_in').length).toBeGreaterThan(1)
  })
  it('uses a proved cleared corridor without a retract entry',async()=>{
    const bounds={minX:-10,minY:-10,minZ:-2,maxX:20,maxY:20,maxZ:5}
    const cleared=ZDexelField.fromBox({...bounds,maxZ:-1},0.1)
    const remaining={bounds,nx:cleared.nx,ny:cleared.ny,resolutionMm:cleared.cell,topZ:cleared.top,bottomZ:bounds.minZ}
    const moves=await build([pass(0),pass(2)],heights,{...policy,cutter:{kind:'flat',diameter:6},linking:{
      stockBounds:bounds,remaining,
      motion:{rapidRate:6000,feedRate:1000,plungeRate:300,maxVelocityMmMin:{z:500},floorHopMm:0.3},
    }})
    const end=moves.findIndex(m=>m.role==='cut'&&m.x===10&&m.y===0)
    const next=moves.findIndex((m,i)=>i>end&&m.role==='cut')
    const link=moves.slice(end+1,next)
    expect(link.every(m=>m.t==='rapid'&&m.role==='rapid')).toBe(true)
    expect(Math.max(...link.map(m=>m.z))).toBeCloseTo(0.3)
  })
  it('floors approach and final retract above proven material',async()=>{
    const moves=await build([pass(0)],{...heights,materialTopZ:20})
    expect(moves[0].z).toBe(20+TRAVERSE_STANDOFF_MM)
    expect(moves.at(-1)!.z).toBe(20+TRAVERSE_STANDOFF_MM)
    expect(moves.filter(m=>m.t==='rapid').every(m=>m.z>=20+TRAVERSE_STANDOFF_MM)).toBe(true)
  })
  it('keeps a higher authored safe plane for approach and final retract',async()=>{
    const moves=await build([pass(0)],{...heights,materialTopZ:2})
    expect(moves[0].z).toBe(10);expect(moves.at(-1)!.z).toBe(10)
  })
  it('cuts the complete pass after each entry',async()=>{
    const moves=await build()
    for(const y of [0,2]) {
      const i=moves.findIndex(m=>m.role==='cut'&&m.y===y)
      expect(moves[i-1]).toMatchObject({x:y===0?0:10,y,z:0})
    }
  })
})

describe('raster validation before motion',()=>{
  it('rejects inverted clearance/retract heights',async()=>{await expect(build(undefined,{...heights,clearanceZ:2})).rejects.toThrow(/clearanceZ/)} )
  it('rejects Feed Height below a pass',async()=>{await expect(build([new Float64Array([0,0,2,1,0,2])])).rejects.toThrow(/feedZ/)} )
  it('rejects pass geometry above clearance',async()=>{await expect(build([new Float64Array([0,0,20,1,0,20])])).rejects.toThrow(/clearanceZ/)} )
  it('rejects empty passes',async()=>{await expect(build([])).rejects.toThrow(/no passes/)} )
  it('rejects non-triple arrays',async()=>{await expect(build([new Float64Array([0,0,0,1])])).rejects.toThrow(/xyz/)} )
  it('rejects single-point passes',async()=>{await expect(build([new Float64Array([0,0,0])])).rejects.toThrow(/needs/)} )
  it('rejects nonfinite pass coordinates',async()=>{await expect(build([new Float64Array([0,0,0,NaN,0,0])])).rejects.toThrow(/non-finite/)} )
  it('rejects nonfinite heights',async()=>{await expect(build(undefined,{...heights,feedZ:NaN})).rejects.toThrow(/non-finite/)} )
  it('rejects nonfinite stock top',async()=>{await expect(build(undefined,{...heights,materialTopZ:NaN})).rejects.toThrow(/materialTopZ/)} )
  it('rejects invalid spacing',async()=>{await expect(build(undefined,heights,{...policy,stepover:0})).rejects.toThrow(/stepover/)} )
  it('rejects missing tool radius',async()=>{await expect(build(undefined,heights,{stepover:2} as LinkPolicy)).rejects.toThrow(/cutterContactRadius/)} )
  it('rejects invalid ramp angle',async()=>{await expect(build(undefined,heights,{...policy,rampAngleDeg:90})).rejects.toThrow(/rampAngleDeg/)} )
})
