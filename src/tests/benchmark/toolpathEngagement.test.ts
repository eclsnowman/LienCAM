import { describe, expect, it } from 'vitest'
import { ZDexelField, removeSweep } from '../../cam3d/stock'
import { FlatEngagementReplay, radialEngagement } from '../../lib/analysis/toolpathEngagement'
import { qualityRadialLimit, qualityStepoverMm } from '../../lib/analysis/toolpathQualityLimits'
import { ADAPTIVE_POLICY } from '../../kernel/ops/adaptive/policy'
import { SIDE_ENTRY_ENGAGEMENT_CAP } from '../../cam3d/strategies/adaptiveRough'
import { scoreToolpath } from '../../lib/analysis/toolpathQuality'
import type { Operation, Tool, ToolpathMove } from '../../types'

const cutter={kind:'flat' as const,diameter:6}
const stock=()=>ZDexelField.fromBox({minX:-10,minY:-10,minZ:-2,maxX:20,maxY:10,maxZ:10},.25)

describe('Owner 2026-11-08: engagement follows physical cutter geometry',()=>{
  it('does not count a wall outside the cutter as contact',()=>{
    const field=stock()
    // The wall starts at y=3.0; cell centres at 3.125 are stock. Translate the
    // cutter down .1 mm: its rim ends at y=2.9, a real .1 mm air gap.
    for(let j=0;j<field.ny;j++)for(let i=0;i<field.nx;i++)
      if(field.centerY(j)<3)field.top[j*field.nx+i]=field.bottom[j*field.nx+i]
    expect(radialEngagement(field,0,-.1,0,1,0,cutter)).toBe(0)
  })

  it('measures the hand-computed .6 mm parallel-pass immersion after a prior sweep',()=>{
    const field=stock(),replay=new FlatEngagementReplay(field,cutter)
    replay.remove({x0:-5,y0:0,z0:0,x1:15,y1:0,z1:0})
    // Prior upper wall y=3. Current centre y=.6: cos(phi)=(3-.6)/3=.8,
    // phi=36.86989765 degrees, ae=3*(1-.8)=.6. One-degree rays: < .032 mm.
    expect(Math.abs(replay.measure(5,.6,0,1,0)-.6)).toBeLessThan(.032)
    expect(replay.measure(5,0,0,1,0)).toBe(0)
    expect(replay.measure(5,0,-1,1,0)).toBe(6)
    expect(field.top.every(z=>z===10)).toBe(true)
  })

  it('replays a vertical plunge without inventing radial plunge load',()=>{
    const replay=new FlatEngagementReplay(stock(),cutter)
    expect(replay.measure(0,0,0,0,0)).toBe(0)
    replay.remove({x0:0,y0:0,z0:10,x1:0,y1:0,z1:0})
    // Centre shifted 1 mm inside the bored disc, moving toward its centre:
    // the rear of the disc is known clear while its untouched forward exit is not.
    expect(replay.measure(1,0,0,-1,0)).toBeLessThan(1)
    expect(replay.measure(1,0,0,1,0)).toBe(6)
  })

  it('uses the local linear ramp envelope, not its lowest endpoint everywhere',()=>{
    const replay=new FlatEngagementReplay(stock(),{kind:'flat',diameter:2})
    replay.remove({x0:0,y0:0,z0:0,x1:10,y1:0,z1:10})
    expect(replay.measure(9,0,1,1,0)).toBe(2)
    expect(replay.measure(6,0,7,1,0)).toBe(0)
  })

  it('honours initially empty/rest-stock columns',()=>{
    const field=stock();field.top.fill(-2)
    const replay=new FlatEngagementReplay(field,cutter)
    expect(replay.measure(0,0,0,1,0)).toBe(0)
    expect(()=>new FlatEngagementReplay(field,{kind:'ball',diameter:6})).toThrow('flat cutter')
  })

  it('exposes the raster/expanded-probe error on a hand-computed side pass',()=>{
    const field=stock()
    removeSweep(field,{x0:-5,y0:0,z0:0,x1:15,y1:0,z1:0},cutter)
    // Direct raster rim queries still have cell error. Continuous history above
    // is the scorecard's authority, rather than inflating R to avoid self stamps.
    expect(radialEngagement(field,5,.6,0,1,0,cutter)).toBeLessThan(.85)
  })

  it('uses continuous stock history in the complete scorecard',()=>{
    const field=stock(),model=ZDexelField.fromColumnTops(field,new Float32Array(field.top.length).fill(-2),-2)
    const feed=(x:number,y:number,z:number,role:ToolpathMove['role']='cut'):ToolpathMove=>({type:'feed',x,y,z,role,feed:600})
    const score=scoreToolpath({stock:field,model,tool:{type:'flat_end_mill',diameter:6} as Tool,
      moves:[feed(-5,0,0),feed(15,0,0),{type:'rapid',role:'rapid',x:0,y:.6,z:12},feed(0,.6,0,'plunge'),feed(10,.6,0)],
      radialLimitMm:1,requestedStepoverMm:.6,requestedScallopMm:null,radialLeaveMm:0,axialLeaveMm:0,
      motion:{axisAccelerations:{x:100,y:100,z:100}},rapidRate:3000,fastTraverseRate:1800,finishRate:600,context:{},retainPerMove:true})
    expect(Math.abs(score.perCutMove!.find(m=>m.move===4)!.maxRadialMm-.6)).toBeLessThan(.032)
    expect(score.resolution.engagementMethod).toBe('continuous-flat-sweeps-v1')
  })
})

describe('engagement ceiling ownership',()=>{
  const op={params:{stepover:.02},passes:{stepover:1.5}} as unknown as Operation
  const tool={diameter:6,feedsAndSpeeds:{default:{stepover:2.4}}} as unknown as Tool
  it('uses strategy ceilings instead of the optimal target',()=>{
    expect(qualityRadialLimit(op,tool,'adaptive_clearing_2d')).toBe(ADAPTIVE_POLICY.caps.slotCeilingDiameters*6)
    expect(qualityRadialLimit(op,tool,'adaptive_3d')).toBe(SIDE_ENTRY_ENGAGEMENT_CAP*6)
    expect(qualityRadialLimit(op,tool,'face')).toBe(1.5)
    expect(qualityRadialLimit(op,tool,'pocket_2d')).toBe(2.4)
  })
  it('converts the 3D stepover fraction to millimetres and retains the 2D optimal load',()=>{
    expect(qualityStepoverMm(op,tool,'adaptive_3d')).toBe(.12)
    expect(qualityStepoverMm({...op,params:{}} as Operation,tool,'adaptive_clearing_2d')).toBe(1.5)
  })
})
