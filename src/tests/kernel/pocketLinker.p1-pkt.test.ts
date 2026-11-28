import { expect, it } from 'vitest'
import { linkPocketMoves } from '../../lib/cam/operationManifest'
import type { ToolpathMove } from '../../types'

it('L1/L2: prices a ring transfer to its cleared plunge endpoint instead of the retract plane', () => {
  const moves: ToolpathMove[] = [{ type: 'feed', role: 'cut', x: 3, y: 3, z: -2, feed: 800 }]
  // Previously cut parallel sweeps leave a broad clear interior. The last cut
  // and the next ring start both have the shared linker's standing-stock gap.
  for (let y = 3; y <= 27; y += 2) {
    moves.push({ type: 'feed', role: 'cut', x: 3, y, z: -2, feed: 800 })
    moves.push({ type: 'feed', role: 'cut', x: 27, y, z: -2, feed: 800 })
  }
  moves.push({ type: 'feed', role: 'cut', x: 15, y: 15, z: -2, feed: 800 })
  const departureIndex = moves.length - 1
  moves.push(
    { type: 'rapid', role: 'rapid', x: 15, y: 15, z: 5 },
    { type: 'rapid', role: 'rapid', x: 10, y: 15, z: 5 },
    { type: 'feed', role: 'plunge', x: 10, y: 15, z: -2, feed: 200 },
    { type: 'feed', role: 'cut', x: 10, y: 16, z: -2, feed: 800 },
  )
  const out = linkPocketMoves(moves, {
    context: {
      stockBounds: { minX: 0, minY: 0, minZ: -5, maxX: 30, maxY: 30, maxZ: 0 },
      motion: { rapidRate: 3000, feedRate: 800, plungeRate: 200, floorHopMm: .3 },
    },
    cutter: { kind: 'flat', diameter: 6 }, clearanceZ: 10, retractZ: 5, materialTopZ: 0,
    cutSweeps(index) {
      const a = moves[index - 1], b = moves[index]
      return b.role === 'cut' || b.role === 'plunge'
        ? [{ x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }] : []
    },
  })
  const transfer = out.slice(departureIndex + 1, -1)
  expect(transfer.length).toBeGreaterThan(0)
  // TOOLPATH-SPEC v2 L1/L2: the shared proof may choose a small floor hop,
  // but a retract and a feed plunge through this already-cleared area waste time.
  expect(Math.max(...transfer.map(m => m.z))).toBeLessThanOrEqual(-1.7 + 1e-9)
  expect(transfer.some(m => m.role === 'plunge')).toBe(false)
  expect(out.at(-1)).toEqual(moves.at(-1))
})

it('L6: names planned rises and both authored final exit legs without changing motion', () => {
  const moves:ToolpathMove[]=[
    {type:'feed',role:'cut',x:0,y:0,z:2,feed:800},
    {type:'rapid',role:'rapid',x:0,y:0,z:5},
    {type:'rapid',role:'rapid',x:20,y:0,z:5},
    {type:'feed',role:'plunge',x:20,y:0,z:2,feed:200},
    {type:'feed',role:'cut',x:21,y:0,z:2,feed:800},
    {type:'rapid',role:'rapid',x:21,y:0,z:5},
    {type:'rapid',role:'rapid',x:21,y:0,z:10,liftReason:'operator-setting'},
  ]
  const out=linkPocketMoves(moves,{
    context:{minimumTravelZ:5,motion:{rapidRate:3000,feedRate:800,plungeRate:200,floorHopMm:.3}},
    cutter:{kind:'flat',diameter:6},clearanceZ:10,retractZ:5,materialTopZ:0,cutSweeps:()=>[],
  })
  const rises=out.filter((m,i)=>i>0&&m.z>out[i-1].z+1e-9)
  expect(rises.map(m=>m.liftReason)).toEqual(['no-proved-stay-down','end-of-op','operator-setting'])
  expect(rises[0].liftReasonDetail).toContain('retract')
  expect(out.slice(-2).map(({liftReason:_,liftReasonDetail:__,...m})=>m))
    .toEqual(moves.slice(-2).map(({liftReason:_,...m})=>m))
})
