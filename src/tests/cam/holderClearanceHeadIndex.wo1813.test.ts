// WO-1813: the indexed cutting-head query must be exactly equivalent to the
// original band scan. These tests keep that scan here as an independent oracle
// and drive the optimized behavior only through trimToolpathToAssemblyReach.

import { describe, expect, it, vi } from 'vitest'

import {strictlyInsideRadius,radiusAtMostDistance} from '../../lib/cam/radialBoundary'
import type { Tool, ToolpathMove } from '../../types'
import { buildToolProfile } from '../../lib/tool/toolProfile'
import {
  trimToolpathToAssemblyReach,
  type SolidColumns,
} from '../../lib/cam/holderClearance'

interface Band {
  bottom: number
  top: number
  radius: number
}

const CELL = 0.01
const GOUGE_TOLERANCE = 0.05
const SLACK = CELL * Math.SQRT1_2

function tool(overrides: Partial<Tool>): Tool {
  return {
    id: 'wo1813-tool', name: 'WO-1813 tool', type: 'flat_end_mill',
    diameter: 6, fluteLength: 5, shankDiameter: 6, overallLength: 5,
    numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: {
      default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 1 },
    },
    ...overrides,
  } as unknown as Tool
}

const TOOLS: readonly Tool[] = [
  tool({ name: 'flat', type: 'flat_end_mill' }),
  tool({ name: 'ball', type: 'ball_end_mill' }),
  tool({ name: 'bull', type: 'bull_nose', cornerRadius: 0.75 }),
  // WO-1975: a cone split into tolerance-high bands.
  tool({ name: 'v-bit', type: 'v_bit', angleFromAxisDeg: 30, tipDiameter: 0.3 }),
  tool({ name: 'lollipop', type: 'lollipop_mill', neckDiameter: 3, shoulderLength: 2 }),
  tool({ name: 'dovetail', type: 'dovetail_mill', angleFromAxisDeg: 60, neckDiameter: 3 }),
  tool({
    name: 'thread', type: 'thread_mill', threadPitch: 1, threadTeethCount: 4,
    threadFormAngleDeg: 60,
  }),
]

/** The head's bands as WO-1975 defines them: each sloped segment split into
 *  equal pieces no taller than the gouge tolerance, every piece as wide as its
 *  wider end. Vertical segments stay one band. */
function splitBands(t: Tool, tolerance: number, slack: number): Band[] {
  const profile = buildToolProfile(t)
  const bands: Band[] = []
  for (let i = 0; i < profile.vertices.length - 1; i++) {
    const a = profile.vertices[i]
    const b = profile.vertices[i + 1]
    if (a.z >= profile.cuttingMaxZ - 1e-9) break
    if (!(b.z > a.z)) continue
    const top = Math.min(b.z, profile.cuttingMaxZ)
    const pieces = a.r === b.r ? 1 : Math.max(1, Math.ceil((top - a.z) / tolerance - 1e-9))
    if (pieces === 1) {
      const radius = Math.max(a.r, b.r) - tolerance + slack
      if (radius > 0) bands.push({ bottom: a.z, top, radius })
      continue
    }
    const radiusAt = (z: number) => a.r + (b.r - a.r) * ((z - a.z) / (b.z - a.z))
    for (let p = 0; p < pieces; p++) {
      const z0 = p === 0 ? a.z : a.z + (top - a.z) * (p / pieces)
      const z1 = p === pieces - 1 ? top : a.z + (top - a.z) * ((p + 1) / pieces)
      const radius = Math.max(radiusAt(z0), radiusAt(z1)) - tolerance + slack
      if (radius > 0) bands.push({ bottom: z0, top: z1, radius })
    }
  }
  return bands
}

function referenceBands(t: Tool): Band[] {
  return splitBands(t, GOUGE_TOLERANCE, SLACK)
}

function oneColumn(spans: readonly number[]): SolidColumns {
  return {
    originX: -CELL / 2,
    originY: -CELL / 2,
    cell: CELL,
    nx: 1,
    ny: 1,
    spanStart: Uint32Array.from([0, spans.length]),
    spanZ: Float64Array.from(spans),
  }
}

/** The pre-WO-1813 loop over every band, with the same arithmetic and comparisons
 *  (bands as WO-1975 splits them). */
function referencePartHits(
  t: Tool,
  part: SolidColumns,
  x: number,
  y: number,
  z = 0,
  lift = 0,
): boolean {
  const tolerance = Math.max(GOUGE_TOLERANCE, 2 * part.cell * Math.SQRT1_2)
  const slack = part.cell * Math.SQRT1_2
  const bands = splitBands(t, tolerance, slack)
  const maxRadius = bands.reduce((widest, band) => Math.max(widest, band.radius), 0)
  const { originX, originY, cell, nx, ny, spanStart, spanZ } = part
  const i0 = Math.max(0, Math.ceil((x - maxRadius - originX) / cell - 0.5))
  const i1 = Math.min(nx - 1, Math.floor((x + maxRadius - originX) / cell - 0.5))
  const j0 = Math.max(0, Math.ceil((y - maxRadius - originY) / cell - 0.5))
  const j1 = Math.min(ny - 1, Math.floor((y + maxRadius - originY) / cell - 0.5))
  for (let j = j0; j <= j1; j++) {
    const dy = originY + (j + 0.5) * cell - y
    for (let i = i0; i <= i1; i++) {
      const column = j * nx + i
      const end = spanStart[column + 1]
      if (spanStart[column] === end) continue
      const dx = originX + (i + 0.5) * cell - x
      const d = Math.hypot(dx, dy)
      if (d > maxRadius) continue
      for (const band of bands) {
        if (band.radius <= d) continue
        const bottom = z + band.bottom + tolerance
        const top = z + lift + band.top
        for (let k = spanStart[column]; k < end; k += 2) {
          if (spanZ[k] < top && spanZ[k + 1] > bottom) return true
        }
      }
    }
  }
  return false
}

function referenceHits(t: Tool, spans: readonly number[], distance: number, z = 0, lift = 0): boolean {
  return referencePartHits(t, oneColumn(spans), distance, 0, z, lift)
}

function optimizedPointHits(t: Tool, spans: readonly number[], distance: number, z = 0): boolean {
  const move: ToolpathMove = { type: 'feed', role: 'cut', x: distance, y: 0, z }
  const moves = [move]
  const result = trimToolpathToAssemblyReach({
    moves, tool: t, part: oneColumn(spans), allowanceMm: 0,
  })
  if (!result.trimmed) {
    expect(result.moves).toBe(moves)
    return false
  }
  expect(result.moves).toHaveLength(0)
  expect(result.stops).toHaveLength(1)
  expect(result.stops[0].blocker).toEqual({ component: 'cutter', obstacle: 'part' })
  return true
}

const bits = new DataView(new ArrayBuffer(8))

function nextUp(value: number): number {
  if (value === Number.POSITIVE_INFINITY) return value
  if (Object.is(value, -0)) value = 0
  bits.setFloat64(0, value)
  let encoded = bits.getBigUint64(0)
  encoded = value >= 0 ? encoded + 1n : encoded - 1n
  bits.setBigUint64(0, encoded)
  return bits.getFloat64(0)
}

function nextDown(value: number): number {
  if (value === Number.NEGATIVE_INFINITY) return value
  if (Object.is(value, 0)) return -Number.MIN_VALUE
  bits.setFloat64(0, value)
  let encoded = bits.getBigUint64(0)
  encoded = value > 0 ? encoded - 1n : encoded + 1n
  bits.setBigUint64(0, encoded)
  return bits.getFloat64(0)
}

describe('WO-1813 indexed cutting-head clearance', () => {
  it('invalidates exact column-radius reuse across repeated heights and lift changes',()=>{
    const nx=32,ny=24,spanStart=new Uint32Array(nx*ny+1),spans:number[]=[]
    for(let c=0;c<nx*ny;c++) {spanStart[c]=spans.length;spans.push(-3,-1,.1+(c%7)*.1,2+(c%5)*.125)}
    spanStart[nx*ny]=spans.length
    const part:SolidColumns={nx,ny,cell:.25,originX:-4,originY:-3,spanStart,spanZ:Float64Array.from(spans)}
    for(const t of TOOLS) {
      const moves:ToolpathMove[]=[]
      for(const z of [0,0,1,0,3,-1,0]) {
        moves.push({type:'feed',role:'cut',x:-6,y:-1,z,feed:100},{type:'feed',role:'cut',x:6,y:1,z,feed:100},
          {type:'rapid',x:6,y:1,z:z+10},{type:'feed',role:'cut',x:-6,y:1,z,feed:100})
      }
      const input={moves,tool:t,part,allowanceMm:0}
      expect(trimToolpathToAssemblyReach(input),t.name).toEqual(trimToolpathToAssemblyReach({...input,columnTiles:false}))
    }
  })
  it('matches the old search across repeated and changing multi-span columns',()=>{
    const nx=24,ny=16,spanStart=new Uint32Array(nx*ny+1),spans:number[]=[]
    for(let c=0;c<nx*ny;c++) {
      spanStart[c]=spans.length
      if(c%13!==0)spans.push(-3,-1,.1+(c%4)*.125,2+(c%3)*.25)
    }
    spanStart[nx*ny]=spans.length
    const part:SolidColumns={nx,ny,cell:.25,originX:-3,originY:-2,spanStart,spanZ:Float64Array.from(spans)}
    for(const t of TOOLS)for(const z of [-2,0,2]) {
      const moves:ToolpathMove[]=[{type:'feed',role:'cut',x:-6,y:-1,z,feed:100},
        {type:'feed',role:'cut',x:6,y:1,z,feed:100},{type:'feed',role:'cut',x:6,y:1,z:z+10,feed:100}]
      const input={moves,tool:t,part,allowanceMm:0}
      expect(trimToolpathToAssemblyReach(input),t.name).toEqual(trimToolpathToAssemblyReach({...input,columnTiles:false}))
    }
  })

  it('matches hypot at radial ULP neighbours and underflow/overflow scales',()=>{
    for(const scale of [1e-160,1e-154,1e-150,1e-100,1,1e100,1e150,1e154,1e160])for(let i=0;i<200;i++) {
      const x=scale*Math.cos(i*.177),y=scale*Math.sin(i*.177),r=Math.hypot(x,y)
      for(const radius of [nextDown(r),r,nextUp(r),r*.5,r*2,r*(1-1e-12),r*(1+1e-12)])
        expect(strictlyInsideRadius(x,y,radius)).toBe(radius>Math.hypot(x,y))
      const square=x*x+y*y,approximate=square>=1e-300&&Number.isFinite(square)
      const distance=approximate?Math.sqrt(square):Math.hypot(x,y),error=approximate?32*Number.EPSILON*distance:0
      for(const radius of [nextDown(r),r,nextUp(r),r*.5,r*2,r*(1-1e-12),r*(1+1e-12)])
        expect(radiusAtMostDistance(radius,distance,error,x,y)).toBe(radius<=Math.hypot(x,y))
    }
    for(const x of [0,-0,NaN,Infinity,Number.MAX_VALUE])for(const y of [0,NaN,Number.MAX_VALUE])for(const r of [0,NaN,Infinity,Number.MAX_VALUE])
      expect(strictlyInsideRadius(x,y,r)).toBe(r>Math.hypot(x,y))
  })
  it('validates cached band endpoints at smoothly changing heights and after lifts',()=>{
    const nx=32,ny=24,spanStart=Uint32Array.from({length:nx*ny+1},(_,i)=>2*i)
    const part:SolidColumns={originX:-4,originY:-3,cell:.25,nx,ny,spanStart,
      spanZ:Float64Array.from(Array.from({length:nx*ny},(_,i)=>[-3,1+(i%9)*.01]).flat())}
    for(const t of TOOLS) {
      const moves:ToolpathMove[]=[]
      for(const base of [0,.05,2,-1])for(let i=0;i<40;i++)moves.push({type:'feed',role:'cut',x:-6+i*.3,y:Math.sin(i*.2),z:base+i*.001,feed:100})
      const request={moves,tool:t,part,allowanceMm:0}
      expect(trimToolpathToAssemblyReach(request),t.name).toEqual(trimToolpathToAssemblyReach({...request,columnTiles:false}))
    }
  })
  it('uses the old hypot verdict only near a radial boundary, with the same complete reach result',()=>{
    const nx=8,ny=8,part:SolidColumns={originX:0,originY:0,cell:.25,nx,ny,
      spanStart:Uint32Array.from({length:nx*ny+1},(_,i)=>2*i),spanZ:Float64Array.from(Array.from({length:nx*ny},()=>[.1,1]).flat())}
    const cutter=tool({type:'ball_end_mill',diameter:4,shankDiameter:4})
    const moves:ToolpathMove[]=[{type:'feed',role:'cut',x:0,y:0,z:0,feed:1000}]
    const spy=vi.spyOn(Math,'hypot')
    try {
      const tiled=trimToolpathToAssemblyReach({moves,tool:cutter,part,allowanceMm:0})
      const count=spy.mock.calls.length;spy.mockClear()
      const scalar=trimToolpathToAssemblyReach({moves,tool:cutter,part,allowanceMm:0,columnTiles:false})
      expect(tiled).toEqual(scalar)
      expect(referencePartHits(cutter,part,0,0)).toBe(true)
      expect(count).toBe(0)
    } finally {spy.mockRestore()}
  })
  it('rejects axially empty columns within a live tile before radial work, with the same complete result', () => {
    const nx=8,ny=8,spanStart=Uint32Array.from({length:nx*ny+1},(_,i)=>2*i)
    const spans=Array.from({length:nx*ny},(_,i)=>i===nx*ny-1?[10,11]:[-2,-1]).flat()
    const part:SolidColumns={originX:0,originY:0,cell:0.25,nx,ny,spanStart,spanZ:Float64Array.from(spans)}
    const cutter=tool({diameter:4,shankDiameter:4})
    const moves:ToolpathMove[]=[{type:'feed',role:'cut',x:0,y:0,z:0,feed:1000}]
    const original=Math.hypot
    let calls=0
    const spy=vi.spyOn(Math,'hypot').mockImplementation((...values)=>{calls++;return original(...values)})
    let tiled,scalar,tiledCalls=0,scalarCalls=0
    try {
      tiled=trimToolpathToAssemblyReach({moves,tool:cutter,part,allowanceMm:0,columnTiles:true})
      tiledCalls=calls;calls=0
      scalar=trimToolpathToAssemblyReach({moves,tool:cutter,part,allowanceMm:0,columnTiles:false})
      scalarCalls=calls
    } finally {spy.mockRestore()}
    expect(tiled).toEqual(scalar)
    expect(tiled!.trimmed).toBe(false)
    expect(scalarCalls).toBeGreaterThan(0)
    expect(tiledCalls).toBeLessThan(scalarCalls)
  })

  it('matches the independent band scan after translating axial boundaries and their ULP neighbours', () => {
    for(const t of TOOLS)for(const z of [-1e6,-0.1,1e6])for(const band of referenceBands(t)) {
      const bottom=(z+band.bottom)+GOUGE_TOLERANCE,top=(z+0)+band.top
      const distance=nextDown(band.radius)
      for(const spans of [[bottom-0.001,bottom],[bottom-0.001,nextUp(bottom)],
        [nextDown(top),top+0.001],[top,top+0.001]]) {
        expect(optimizedPointHits(t,spans,distance,z),`${t.name} Z=${z} spans=${spans}`)
          .toBe(referenceHits(t,spans,distance,z))
      }
    }
  })

  it('matches the old scan at every radial and axial boundary for monotone and undercut profiles', () => {
    let comparisons = 0
    for (const t of TOOLS) {
      const bands = referenceBands(t)
      for (const band of bands) {
        const bottom = band.bottom + GOUGE_TOLERANCE
        const top = band.top
        const spanCases = [
          [bottom - 0.001, bottom],
          [bottom - 0.001, nextUp(bottom)],
          [nextDown(top), top + 0.001],
          [top, top + 0.001],
          [bottom - 0.001, top + 0.001],
        ]
        for (const distance of [nextDown(band.radius), band.radius, nextUp(band.radius)]) {
          for (const spans of spanCases) {
            const expected = referenceHits(t, spans, distance)
            expect(optimizedPointHits(t, spans, distance, 0),
              `${t.name}: radius=${distance}, spans=${spans.join(',')}`).toBe(expected)
            comparisons++
          }
        }
      }
    }
    expect(comparisons).toBeGreaterThan(1_000)
  })

  it('matches empty columns and multiple disjoint Z spans without unioning axial gaps', () => {
    const ball = TOOLS.find((t) => t.name === 'ball')!
    const bands = referenceBands(ball)
    const radius = nextDown(bands[Math.floor(bands.length / 2)].radius)
    const spans = [
      -2, -1,
      bands[2].top, bands[4].bottom + GOUGE_TOLERANCE,
      bands[10].bottom + GOUGE_TOLERANCE + 1e-6, bands[10].top + 1e-6,
      20, 21,
    ]
    expect(optimizedPointHits(ball, [], radius)).toBe(referenceHits(ball, [], radius))
    expect(optimizedPointHits(ball, spans, radius)).toBe(referenceHits(ball, spans, radius))
  })

  it('uses the same positive-lift verdict when deciding whether a clear run can retract', () => {
    const flat = TOOLS[0]
    const cell = 0.25
    const originX = -20
    const nx = 160
    const spanStart = new Uint32Array(nx + 1)
    const spanZ: number[] = []
    for (let i = 0; i < nx; i++) {
      spanStart[i] = spanZ.length
      const center = originX + (i + 0.5) * cell
      if (center < -2) spanZ.push(6, 7)
      else if (center <= 2) spanZ.push(0.1, 1)
    }
    spanStart[nx] = spanZ.length
    const part: SolidColumns = {
      originX, originY: -cell / 2, cell, nx, ny: 1,
      spanStart, spanZ: Float64Array.from(spanZ),
    }
    expect(referencePartHits(flat, part, -10, 0, 0, 0)).toBe(false)
    expect(referencePartHits(flat, part, -10, 0, 0, 10)).toBe(true)

    const result = trimToolpathToAssemblyReach({
      moves: [
        { type: 'feed', role: 'cut', x: -10, y: 0, z: 0, feed: 1000 },
        { type: 'feed', role: 'cut', x: 0, y: 0, z: 0, feed: 1000 },
        { type: 'feed', role: 'cut', x: 10, y: 0, z: 10, feed: 1000 },
      ],
      tool: flat, part, allowanceMm: 0,
    })
    expect(result.trimmed).toBe(true)
    expect(result.moves.length).toBeGreaterThan(0)
    expect(result.moves.every((move) => move.x > 0)).toBe(true)
    expect(result.warnings.join('\n')).toMatch(/could not lift out.*part/)
  })

  it('preserves the old bisection boundary through the public trim result', () => {
    const flat = TOOLS[0]
    const nx = 81
    const spanStart = new Uint32Array(nx + 1)
    const spanZ: number[] = []
    for (let i = 0; i < nx; i++) {
      spanStart[i] = spanZ.length
      const center = -10 + (i + 0.5) * 0.25
      if (center >= 0) spanZ.push(0.1, 1)
    }
    spanStart[nx] = spanZ.length
    const part: SolidColumns = {
      originX: -10, originY: -0.125, cell: 0.25, nx, ny: 1,
      spanStart, spanZ: Float64Array.from(spanZ),
    }
    const moves: ToolpathMove[] = [
      { type: 'feed', role: 'cut', x: -8, y: 0, z: 0, feed: 1000 },
      { type: 'feed', role: 'cut', x: 8, y: 0, z: 0, feed: 1000 },
    ]
    const result = trimToolpathToAssemblyReach({ moves, tool: flat, part, allowanceMm: 0 })
    expect(result.trimmed).toBe(true)
    expect(result.stops).toHaveLength(1)
    expect(result.stops[0].blocker).toEqual({ component: 'cutter', obstacle: 'part' })
    let clearT = 0
    let blockedT = 1
    const steps = 64
    for (let step = 1; step <= steps; step++) {
      const t = step / steps
      const x = -8 + 16 * t
      if (referencePartHits(flat, part, x, 0)) {
        blockedT = t
        clearT = (step - 1) / steps
        break
      }
    }
    for (let i = 0; i < 14; i++) {
      const mid = (clearT + blockedT) / 2
      if (referencePartHits(flat, part, -8 + 16 * mid, 0)) blockedT = mid
      else clearT = mid
    }
    expect(result.stops[0].stoppedAt?.x).toBe(-8 + 16 * clearT)
    expect(result.stops[0].resumedAt).toBeUndefined()
  })
})
