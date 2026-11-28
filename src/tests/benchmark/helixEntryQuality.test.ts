import { describe, expect, it } from 'vitest'
import { emitFeature, type EmitContext } from '../../lib/cam/adaptiveClearing2d/engine/emit'
import type { FeatureResult } from '../../lib/cam/adaptiveClearing2d/engine/processFeature'
import { ZDexelField } from '../../cam3d/stock'
import { scoreToolpath, type QualityInput } from '../../lib/analysis/toolpathQuality'
import { classifyHelixEntries, type HelixEntryRules } from '../../lib/analysis/toolpathHelixEntry'
import type { Tool } from '../../types'

const rules:HelixEntryRules={maxDiameterMm:5.4,minRadiusMm:.2,maxRampAngleDeg:3,edgeBackoffMm:.01}
function entry(diameter=6, direction:'climb'|'conventional'='climb', radius=diameter*.45) {
  const plan={startPoint:{x:0,y:0},passes:[{type:'entry',point:{x:0,y:0},radius,mode:'helix'},
    {type:'cut',points:[{x:0,y:-radius},{x:diameter*.1,y:-radius}]}],entries:[],cleared:[],cutRegion:[],residual:[],stats:{}} as unknown as FeatureResult
  const ctx:EmitContext={heights:{clearanceZ:5,retractZ:3,feedZ:1,topZ:0,bottomZ:-2},
    feeds:{feedRate:800,plungeRate:200,rampRate:300,leadInRate:800,leadOutRate:800,fastTraverseRate:3000,finishRate:800},
    stepdown:5,helixAngleDeg:3,millingDirection:direction}
  return emitFeature(plan,ctx)
}
function input(moves=entry(),diameter=6):QualityInput {
  const stock=ZDexelField.fromBox({minX:-8,minY:-8,minZ:-3,maxX:20,maxY:8,maxZ:0},.25)
  const model=ZDexelField.fromColumnTops(stock,new Float32Array(stock.top.length).fill(-3),-3)
  return {moves,stock,model,tool:{type:'flat_end_mill',diameter} as Tool,radialLimitMm:diameter*.75,
    requestedStepoverMm:diameter*.25,requestedScallopMm:null,radialLeaveMm:0,axialLeaveMm:0,
    motion:{axisAccelerations:{x:100,y:100,z:100}},rapidRate:3000,fastTraverseRate:1800,finishRate:600,
    context:{},retainPerMove:true,helixEntryRules:{...rules,maxDiameterMm:diameter*.9}}
}

describe('Owner 2026-10-31: measure entry against its own geometry',()=>{
  it.each([['climb',6],['conventional',6],['climb',2],['conventional',2]] as const)(
    '%s, tool %s mm: retains unavoidable bore peaks without charging the cutting ceiling',(direction,diameter)=>{
      const args=input(entry(diameter,direction),diameter),score=scoreToolpath(args)
      const legacy=scoreToolpath({...args,helixEntryRules:undefined})
      expect(legacy.metrics.overLimitCutLengthShare).toBeGreaterThan(.1)
      expect(score.metrics.overLimitCutLengthShare).toBe(0)
      expect(score.metrics.engagementSpikes).toBe(0)
      // Physical measurements and every safety/finish/time metric stay intact.
      expect(score.metrics.maxRadialEngagementMm).toBeGreaterThan(diameter*.98)
      for(const key of Object.keys(score.metrics) as (keyof typeof score.metrics)[])
        if(key!=='overLimitCutLengthShare'&&key!=='engagementSpikes')expect(score.metrics[key],key).toBe(legacy.metrics[key])
      expect(score.helixEntries).toHaveLength(1)
      expect(score.helixEntries![0].accepted).toBe(true)
      expect(score.helixEntries![0].floorTurns).toBeCloseTo(1,8)
    })

  it('charges the exit into uncut stock even when the preceding bore is valid',()=>{
    const moves=entry();moves.push({type:'feed',role:'cut',x:15,y:-2.7,z:-2,feed:800})
    const score=scoreToolpath(input(moves))
    expect(score.helixEntries![0].accepted).toBe(true)
    expect(score.metrics.overLimitCutLengthShare).toBeGreaterThan(.05)
    expect(score.metrics.engagementSpikes).toBeGreaterThan(0)
  })

  it.each(['steep','small','large','two floors','no descent','noncircle','reversal'])(
    'does not exempt an invalid tagged entry: %s',fault=>{
      const moves=entry(),first=moves.findIndex(m=>m.role==='helix'),last=moves.findLastIndex(m=>m.role==='helix')
      const altered={...rules}
      if(fault==='steep')altered.maxRampAngleDeg=1
      if(fault==='small')altered.minRadiusMm=3
      if(fault==='large')altered.maxDiameterMm=3
      if(fault==='two floors')moves.splice(last+1,0,...moves.slice(last-31,last+1))
      if(fault==='no descent')for(let i=first-1;i<=last;i++)moves[i].z=-2
      if(fault==='noncircle')moves[first+5].x+=.1
      if(fault==='reversal')moves[first+5]={...moves[first+3]}
      const score=scoreToolpath({...input(moves),helixEntryRules:altered})
      expect(score.helixEntries![0].accepted).toBe(false)
      expect(score.metrics.overLimitCutLengthShare).toBeGreaterThan(0)
    })

  it('does not exempt a straight slot relabelled helix',()=>{
    const moves=Array.from({length:10},(_,i)=>({type:'feed' as const,role:'helix' as const,x:i-5,y:0,z:-1-i*.01,feed:300}))
    expect(classifyHelixEntries(moves,6,rules)[0].accepted).toBe(false)
    expect(scoreToolpath(input(moves)).metrics.overLimitCutLengthShare).toBeGreaterThan(0)
  })

  it('does not grant bore credit to a larger circle leaving a central core',()=>{
    const entries=classifyHelixEntries(entry(6,'climb',3.2),6,{...rules,maxDiameterMm:8})
    expect(entries[0].accepted).toBe(false)
    expect(entries[0].reason).toContain('overlapping-bore')
  })
})
