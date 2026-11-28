import { expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { connectionOutcome } from './stayDownOutcome.r3'
import { ZDexelField, removeSweep, engagementAt } from '../../cam3d/stock'
import type { IrMove } from '../../cam3d/ir/types'
import '../../lib/cam/rasterLinkRuntime'
import { reprovePublishedReturns } from '../../cam3d/rough/publishedReturns'
vi.mock('../../kernel/ops/adaptive/policy', async importOriginal => {
  const actual = await importOriginal<typeof import('../../kernel/ops/adaptive/policy')>()
  return typedMock<typeof import('../../kernel/ops/adaptive/policy')>({...actual, ADAPTIVE_MOTION_SWITCHES:{...actual.ADAPTIVE_MOTION_SWITCHES,keepDownLinksSmooth:true}})
})

const cutter = { kind:'flat' as const, diameter:2 }
const machine = { rapidRate:5000, feedRate:900, plungeRate:300, floorHopMm:0.3, maxVelocityMmMin:{z:120} }
const flight = (z:number): IrMove[] => [
  {t:'rapid',role:'rapid',x:5,y:10,z},
  {t:'rapid',role:'rapid',x:25,y:10,z},
  {t:'rapid',role:'rapid',x:25,y:10,z:5},
]
it('detects a gratuitous lift while a stock-clear full-gap alternative is within 10%', () => {
  const stock = ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:30,maxY:20,maxZ:0},0.5)
  const outcome = connectionOutcome(stock,cutter,{x:5,y:10,z:5},flight(15),machine)
  expect(outcome.actualProof.legal).toBe(true)
  expect(outcome.kind).toBe('avoidable-lift')
})
it('distinguishes a low return from a flight and proves the blocked low alternative against standing stock', () => {
  const stock = ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:30,maxY:20,maxZ:10},0.5)
  for (const x of [5,25]) removeSweep(stock,{x0:x,y0:10,z0:5,x1:x,y1:10,z1:5},{kind:'flat',diameter:8})
  const coverage={minX:0,minY:0,maxX:30,maxY:20,materialTopZ:10}
  const outcome=connectionOutcome(stock,cutter,{x:5,y:10,z:5},flight(15),machine,coverage)
  expect(outcome.actualProof.legal).toBe(true)
  expect(outcome.kind).toBe('stock-or-gap')
  expect(outcome.alternatives?.every(a=>!a.proof.legal)).toBe(true)
  const empty=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:30,maxY:20,maxZ:0},0.5)
  expect(connectionOutcome(empty,cutter,{x:5,y:10,z:5},flight(6),machine).kind).toBe('stay-down')
})

it('repairs complete published transfers while preserving every cutting move and original landing', () => {
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:30,maxY:20,maxZ:0},0.25)
  const cut:IrMove={t:'feed',role:'cut',x:5,y:10,z:5}
  const next:IrMove={t:'feed',role:'finish',x:26,y:10,z:5}
  const before=[cut,...flight(15),next]
  const after=reprovePublishedReturns({moves:before,stock,cutter,machine,clearanceZ:20})
  expect(after.filter(m=>m.role==='cut'||m.role==='finish')).toEqual([cut,next])
  const connection=after.slice(1,-1)
  expect(Math.max(...connection.map(m=>m.z))).toBe(6)
  expect(connection.at(-1)).toMatchObject({x:25,y:10,z:5})
  expect(connectionOutcome(stock,cutter,cut,connection,machine).actualProof.legal).toBe(true)
  expect(connectionOutcome(stock,cutter,cut,flight(15),machine).kind).toBe('avoidable-lift')
})

it('retains a raised full-gap connection when the low corridor crosses standing stock', () => {
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:30,maxY:20,maxZ:10},0.5)
  for(const x of [5,25]) removeSweep(stock,{x0:x,y0:10,z0:5,x1:x,y1:10,z1:5},{kind:'flat',diameter:8})
  const cut:IrMove={t:'feed',role:'cut',x:5,y:10,z:5}
  const next:IrMove={t:'feed',role:'finish',x:25,y:10,z:5}
  const coverage={minX:0,minY:0,maxX:30,maxY:20,materialTopZ:10}
  const after=reprovePublishedReturns({moves:[cut,...flight(15),next],stock,cutter,machine,clearanceZ:20,coverage})
  const outcome=connectionOutcome(stock,cutter,cut,after.slice(1,-1),machine,coverage)
  expect(outcome.actualProof.legal).toBe(true)
  expect(outcome.kind).toBe('stock-or-gap')
  expect(after.filter(m=>m.role==='cut'||m.role==='finish')).toEqual([cut,next])
})

it('detects a blocked straight challenger with an independently proved legal low detour', () => {
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:35,maxY:25,maxZ:10},0.25)
  for(const [x0,y0,x1,y1] of [[5,5,25,5],[25,5,25,15]])
    removeSweep(stock,{x0,y0,z0:5,x1,y1,z1:5},{kind:'flat',diameter:10})
  const from={x:5,y:5,z:5}, to={x:25,y:15,z:5}
  const detour:IrMove[]=[{t:'rapid',role:'rapid',...from,z:6},
    {t:'rapid',role:'rapid',x:20,y:5,z:6},{t:'rapid',role:'rapid',x:25,y:10,z:6},
    {t:'rapid',role:'rapid',...to,z:6},{t:'rapid',role:'rapid',...to}]
  // This constructive oracle is independent of the planner's candidate list.
  expect(connectionOutcome(stock,cutter,from,detour,machine).actualProof.legal).toBe(true)
  const raised:IrMove[]=[{t:'rapid',role:'rapid',...from,z:15},
    {t:'rapid',role:'rapid',...to,z:15},{t:'rapid',role:'rapid',...to}]
  const outcome=connectionOutcome(stock,cutter,from,raised,machine)
  expect(outcome.alternatives![0].proof.legal).toBe(false)
  expect(outcome.kind).toBe('avoidable-lift')
})

it('rejects a faster diagonal that would cut a standing column and keeps the proved fed spoke', () => {
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:30,maxY:20,maxZ:6},0.1)
  stock.top.fill(0)
  stock.top[100*stock.nx+62]=5.5
  const cut:IrMove={t:'feed',role:'cut',x:5,y:10,z:5}
  const next:IrMove={t:'feed',role:'finish',x:26,y:10,z:5}
  const connection:IrMove[]=[{t:'rapid',role:'rapid',x:5,y:10,z:6},
    {t:'feed',role:'link',x:8,y:10,z:6,f:5000},{t:'rapid',role:'rapid',x:23,y:10,z:6},
    {t:'feed',role:'link',x:25,y:10,z:6,f:5000},{t:'rapid',role:'rapid',x:25,y:10,z:5}]
  expect(engagementAt(stock,{x0:5,y0:10,z0:5,x1:8,y1:10,z1:6},cutter)).toBeGreaterThan(0)
  expect(connectionOutcome(stock,cutter,cut,connection,machine).actualProof.legal).toBe(true)
  const after=reprovePublishedReturns({moves:[cut,...connection,next],stock,cutter,machine,clearanceZ:20})
  expect(after[1]).toMatchObject({t:'rapid',x:5,y:10,z:6})
  expect(connectionOutcome(stock,cutter,cut,after.slice(1,-1),machine).actualProof.legal).toBe(true)
})

it('audits bounded wall phases with cutter proof and full-gap flight endpoints, never labels alone',()=>{
  const stock=ZDexelField.fromBox({minX:-5,minY:0,minZ:0,maxX:15,maxY:20,maxZ:10},.05)
  for(let j=0;j<stock.ny;j++)for(let i=0;i<stock.nx;i++)if(stock.centerX(i)>0)stock.top[j*stock.nx+i]=0
  const from={x:1,y:5,z:5},next:IrMove={t:'feed',role:'cut',x:1,y:11,z:5}
  const route:IrMove[]=[
    {t:'feed',role:'link',linkPhase:'departure',x:2.1,y:5,z:5},
    {t:'feed',role:'link',x:2.1,y:10,z:5},
    {t:'feed',role:'link',linkPhase:'arrival',x:1,y:10,z:5},
  ]
  const prove=(moves:IrMove[])=>connectionOutcome(stock,cutter,from,moves,machine,undefined,20,undefined,next).actualProof.legal
  expect(prove(route)).toBe(true)
  // A flight cannot borrow the arrival's bare-cutter proof, even with a label.
  expect(prove([route[0],{...route[1],x:1,linkPhase:'arrival'},...route.slice(1)])).toBe(false)
  expect(prove([{...route[0],x:1.5},...route.slice(1)])).toBe(false)
  expect(prove([...route.slice(0,-1),{...route[2],x:.5}])).toBe(false)
})
