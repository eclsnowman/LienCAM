import {expect,it,vi} from 'vitest'
import type {ZDexelField} from '../../cam3d/stock'
import {remainingAbove} from '../../cam3d/stock'
import {area} from '../../cam3d/geom2d'
import {typedMock} from '../support/typedMock'

const observed=vi.hoisted(()=>({
 fields:[] as {field:ZDexelField;top:number[]}[],
 queries:[] as {part:ZDexelField;z:number}[],
}))
vi.mock('../../cam3d/rough',async importOriginal=>{
 const actual=await importOriginal<typeof import('../../cam3d/rough')>()
 return typedMock<typeof actual>({...actual,
  buildPartHeightField:async(...args)=>{
   const field=await actual.buildPartHeightField(...args)
   observed.fields.push({field,top:Array.from(field.top)})
   return field
  },
  cutRegionAt:(...args)=>{
   observed.queries.push({part:args[1],z:args[2]})
   return actual.cutRegionAt(...args)
  },
 })
})
const {chainScene,planChain}=await import('../benchmark/chainRunner')
const {chainsForTier}=await import('../benchmark/registry')

it('keeps the authored pocket outer-wall height field unchanged by bulk boss skin', {timeout:240_000},async()=>{
 const authored=chainsForTier('full').find(c=>c.id==='feature-block-step-rough-finish')!
 const chain={...authored,steps:authored.steps.slice(0,1)}
 const scene=await chainScene(chain)
 expect(Number(scene.setups[0].operations[0].params.axialStockToLeave)).toBeGreaterThan(0)
 observed.fields.length=0;observed.queries.length=0
 const planned=await planChain(chain)
 expect(planned.steps[0].moves.length).toBeGreaterThan(0)
 const pockets=observed.queries.filter(q=>remainingAbove(q.part,q.z).some(ring=>area(ring)<0))
 expect(pockets.length).toBeGreaterThan(0)
 for(const part of new Set(pockets.map(q=>q.part))){
  const original=observed.fields.find(({field,top})=>field.nx===part.nx&&field.ny===part.ny
   &&field.originX===part.originX&&field.originY===part.originY&&field.cell===part.cell
   &&top.every((height,index)=>height===part.top[index]))
  expect(original,'pocket model envelope must not gain a bulk axial offset').toBeDefined()
 }
})
