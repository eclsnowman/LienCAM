import { beforeAll, expect, it, vi } from 'vitest'
import type { ToolpathMove } from '../../../types'
import * as clipper from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { makeFloorHopCorridorProof } from '../../../lib/cam/adaptiveClearing2d/engine/rapidCorridor'

beforeAll(async()=>{await clipper.ensureEngineClipperReady()})

const route=[{x:10,y:0},{x:20,y:0}]
function cleared(z:number):ToolpathMove[] {
  const moves:ToolpathMove[]=[{type:'rapid',role:'rapid',x:0,y:-5,z:z+1}]
  for(let y=-5;y<=5;y++) moves.push(
    {type:'rapid',role:'rapid',x:0,y,z},
    {type:'feed',role:'cut',x:40,y,z,feed:1000},
  )
  moves.push({type:'rapid',role:'rapid',x:10,y:0,z})
  return moves
}

it('reuses an identical qualified corridor at another emitted depth without repeating native geometry',()=>{
  const proof=makeFloorHopCorridorProof(2,3)
  const swept=vi.spyOn(clipper,'offsetOpenRound')
  try {
    expect(proof(cleared(-2),route,-2)).toBe(true)
    const first=swept.mock.calls.length
    expect(first).toBeGreaterThan(0)
    expect(proof(cleared(-4),route,-4)).toBe(true)
    expect(swept.mock.calls.length-first).toBe(0)
  }finally{swept.mockRestore()}
})

it.each([undefined,0,1])('retains depth, actual-feed, prefix and whole-route proofs with cache budget %s',budget=>{
  const proof=makeFloorHopCorridorProof(2,3,budget)
  const empty:ToolpathMove[]=[{type:'rapid',role:'rapid',...route[0],z:-4}]
  expect(proof(empty,route,-4)).toBe(false)
  expect(proof(cleared(-4),route,-4)).toBe(true)
  // Another emission cannot borrow the first emission's already cleared stock.
  expect(proof([...empty],route,-4)).toBe(false)
  const history=cleared(-2)
  expect(proof(history,route,-2)).toBe(true)
  history.push({type:'rapid',role:'rapid',...route[0],z:-4})
  expect(proof(history,route,-4)).toBe(false)
  history.push(...cleared(-4))
  expect(proof(history,route,-4)).toBe(true)
  history.push({type:'rapid',role:'rapid',...route[0],z:-2})
  expect(proof(history,route,-2)).toBe(true)

  const rapidOnly=cleared(-4).map(m=>({...m,type:'rapid' as const,role:'rapid' as const}))
  expect(proof(rapidOnly,route,-4)).toBe(false)
  const ramps=cleared(-4).map(m=>m.type==='feed'?{...m,z:-4.5}:m)
  expect(proof(ramps,route,-4)).toBe(false)
  const translated=cleared(-4).map(m=>({...m,y:m.y+20}))
  translated.push({type:'rapid',role:'rapid',...route[0],z:-4})
  expect(proof(translated,route,-4)).toBe(false)
  const deep=cleared(-4)
  expect(proof(deep,[route[0]],-4)).toBe(false)
  expect(proof(deep,[route[0],{x:50,y:0}],-4)).toBe(false)
  expect(proof(deep,[route[0],{x:10,y:20},route[1]],-4)).toBe(false)
  expect(proof(deep,route,-4)).toBe(true)
})

it('does not quantize distinct input coordinates into one memo key',()=>{
  const proof=makeFloorHopCorridorProof(2,3)
  const swept=vi.spyOn(clipper,'offsetOpenRound')
  try {
    expect(proof(cleared(-2),route,-2)).toBe(true)
    const first=swept.mock.calls.length
    const shifted=cleared(-4).map(m=>({...m,x:m.x+0.000001}))
    shifted[shifted.length-1]={...shifted.at(-1)!,...route[0]}
    expect(proof(shifted,route,-4)).toBe(true)
    expect(swept.mock.calls.length).toBeGreaterThan(first)
  }finally{swept.mockRestore()}
})
