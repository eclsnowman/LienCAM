// @vitest-environment jsdom
//
// P4-143 (found in the #2546 review; same on main): a drilled plate, Contour on All loops to profile
// it. The loops are the plate outline plus the holes Find holes landed (circles typed 'contour').
// The new Contour started on Outside for every loop, so it cut the outline right and also ran a ring
// OUTSIDE every hole, into the plate, top to bottom. The owner (11-27): the side starts on what the
// geometry says (the outline Outside, holes Inside), and the person can always override it.
import { act } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, Setup, Tool } from '../../types'
import type { ContourWorkerPayload, LoopData } from '../../lib/cam/types'
import type { ContourSide } from '../../lib/cam/contourSide'
import { buildContourToolpath } from '../../lib/cam/contour2d'
import { contourAutoFloors, contourLoopReadings } from '../../lib/project/contourSideDefault'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card/createTarget')

const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 40, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const ring = (cx: number, cy: number, r: number) => Array.from({ length: 64 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 32), y: cy + r * Math.sin(i * Math.PI / 32) }))
// a 100 x 80 plate with two Ø12 and one Ø10 found holes (each one big enough for the 6 mm cutter)
const HOLES = [{ id: 'p~a', cx: 20, cy: 20, d: 12 }, { id: 'p~b', cx: 80, cy: 20, d: 12 }, { id: 'p~c', cx: 50, cy: 55, d: 10 }]
const scan = { id: 'scan', name: 'Holes', color: '#888', visible: true, derived: true,
  holes: HOLES.map(h => ({ center: [h.cx, h.cy], diameter: h.d, topZ: 16, loopId: h.id })) } as unknown as Layer2D
const circles = HOLES.map(h => ({ id: h.id, closed: true, type: 'contour', area: Math.PI * h.d * h.d / 4, layerId: scan.id, points: ring(h.cx, h.cy, h.d / 2) })) as Loop2D[]
const outline = { id: 'p~outline', closed: true, type: 'contour', area: 8000, layerId: 'top',
  points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }] } as Loop2D
const plate = { id: 'plate', name: 'drilled plate', loaded: true, type: 'brep', format: 'step', position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 }, layers2d: [scan], loops: [outline, ...circles], loopsVersion: 1 } as unknown as ImportedGeometry
// the same plate drawn in a DXF: the import's nesting types the hole 'hole'
const drawnHole = { id: 'd~hole', closed: true, type: 'hole', area: 113, layerId: 'l0', points: ring(50, 40, 6).reverse() } as Loop2D
const drawing = { id: 'drawing', name: 'Drawing', loaded: true, type: 'dxf', format: 'dxf', position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 }, layers2d: [], loops: [{ ...outline, id: 'd~outline' }, drawnHole], loopsVersion: 1 } as unknown as ImportedGeometry

// a DXF that keeps its holes on their own layer (as Leadscrew_Stepper_Mount.DXF does): the import's
// nesting runs per layer, so the hole is typed 'contour' like the outline
const layeredDrawing = { ...drawing, id: 'layered', loops: [{ ...outline, id: 'q~outline', layerId: 'outer' },
  { ...drawnHole, id: 'q~hole', type: 'contour', layerId: 'holes', points: ring(50, 40, 6) }] } as unknown as ImportedGeometry
// the shop-job bracket (fix_block_pocket.step): an 80 x 60 x 20 block, a 50 x 30 pocket 8 deep, a
// 12 x 8 island standing on its floor. Contour on the part after Adaptive picked the pocket floor:
// the floor face's loops at Z 12 (part-local), its outline (the pocket wall's foot) and its island.
const floorLayer = { id: 'floor', name: 'Face 14 loops', color: '#888', visible: true, derived: true, frame: 'geometry_local',
  projectionPlane: { origin: { x: 0, y: 0, z: 12 }, normal: { x: 0, y: 0, z: 1 } } } as unknown as Layer2D
const pocketWall = { id: 'b~wall', closed: true, type: 'contour', area: 1500, layerId: 'floor',
  points: [{ x: 15, y: 15 }, { x: 65, y: 15 }, { x: 65, y: 45 }, { x: 15, y: 45 }] } as Loop2D
const island = { id: 'b~island', closed: true, type: 'hole', area: 96, layerId: 'floor',
  points: [{ x: 34, y: 26 }, { x: 34, y: 34 }, { x: 46, y: 34 }, { x: 46, y: 26 }] } as Loop2D
const bracket = { id: 'bracket', name: 'fix_block_pocket', loaded: true, type: 'brep', format: 'step', position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 }, boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 } },
  layers2d: [floorLayer], loops: [pocketWall, island], loopsVersion: 1 } as unknown as ImportedGeometry

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 16 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, geometry: [plate, drawing, layeredDrawing, bracket] } })
})

const side = () => (card.useOperationCreateTarget.getState()!.draft.params as { side?: string }).side
const newContourOn = (geometryId: string) => {
  act(() => card.requestOperationCreate('contour_2d'))
  act(() => card.editLiveDraft('toolId', 'flat'))
  act(() => card.editLiveDraft('params.geometryId', geometryId))
}

describe('a new Contour on a plate outline and its holes starts on Auto', () => {
  it('All loops on the drilled plate: Auto, and the saved Contour keeps it', () => {
    newContourOn('plate')
    expect(side()).toBe('auto')
    let result: ReturnType<typeof card.createFromDraft> | undefined
    act(() => { result = card.createFromDraft(card.useOperationCreateTarget.getState()!) })
    expect(result?.ok, JSON.stringify(result)).toBe(true)
    expect((useCamStore.getState().project.setups[0].operations[0].params as { side: string }).side).toBe('auto')
  })

  it('the same plate from a DXF (its hole typed by the import) also starts on Auto', () => {
    newContourOn('drawing')
    expect(side()).toBe('auto')
  })

  it('a DXF with its holes on their own layer starts on Auto too (nesting over the part, not the layer)', () => {
    newContourOn('layered')
    expect(side()).toBe('auto')
  })

  it('the bracket, after its pocket floor was picked: Auto', () => {
    newContourOn('bracket')
    expect(side()).toBe('auto')
  })

  it('the person can override it: Outside stays Outside when loops are picked afterwards', () => {
    newContourOn('plate')
    act(() => card.editLiveDraft('params.side', 'outer'))
    act(() => card.selectLiveDraftLoops([outline.id, 'p~a']))
    expect(side()).toBe('outer')
  })
})

describe('Contour Auto on the drilled plate', () => {
  beforeAll(async () => { await ensureClipperReady() })
  const payload = (sideOf: ContourSide): ContourWorkerPayload => ({
    opId: 'op', setupId: 'su', tool: { ...flat, material: 'carbide', coating: 'none', notes: '', angleFromAxisDeg: 0 } as Tool,
    params: { side: sideOf, direction: 'climb', geometryId: 'plate', loopIds: [], tabs: false },
    heights: { clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -4, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 1.5, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
    loops: [outline, ...circles].map(l => ({ id: l.id, closed: true, type: l.type, points: l.points })) as LoopData[],
    loopReadings: contourLoopReadings([plate], 0),
    wcsOrigin: { x: 0, y: 0, z: 0 },
  } as ContourWorkerPayload)
  /** How deep (mm) a cutting move's cutter edge reaches into the plate's material: inside the outline
   *  and outside every hole. 0 means the cutter never touched the finished part. */
  const intoPart = (moves: ReturnType<typeof buildContourToolpath>) => {
    let worst = 0
    for (const m of moves) {
      if (m.type === 'rapid' || m.z >= 0) continue
      // signed distance into the 100 x 80 outline (>0 inside the plate; outside a corner it is the corner distance)
      const ox = Math.max(-m.x, m.x - 100, 0), oy = Math.max(-m.y, m.y - 80, 0)
      const toOutline = ox > 0 || oy > 0 ? -Math.hypot(ox, oy) : Math.min(m.x, 100 - m.x, m.y, 80 - m.y)
      const toHoleWall = Math.min(...HOLES.map(h => Math.hypot(m.x - h.cx, m.y - h.cy) - h.d / 2))   // >0 outside the holes
      const centreDepth = Math.min(toOutline, toHoleWall)          // centre's depth into material
      worst = Math.max(worst, centreDepth + 3)                     // + cutter radius: the edge's depth
    }
    return worst
  }
  const cutsAround = (moves: ReturnType<typeof buildContourToolpath>, h: typeof HOLES[number]) =>
    moves.some(m => m.type !== 'rapid' && m.z < 0 && Math.abs(Math.hypot(m.x - h.cx, m.y - h.cy) - (h.d / 2 - 3)) < 0.05)

  it('cuts the outline Outside and every hole Inside, never into the plate', () => {
    const notes: string[] = []
    const moves = buildContourToolpath(payload('auto'), undefined, m => notes.push(m))
    expect(intoPart(moves)).toBeLessThan(0.01)
    for (const h of HOLES) expect(cutsAround(moves, h), `hole at ${h.cx},${h.cy} cut inside`).toBe(true)
    expect(moves.some(m => m.type !== 'rapid' && m.z < 0 && Math.abs(m.x + 3) < 0.05), 'outline cut outside').toBe(true)
    expect(notes.filter(n => /too small/.test(n))).toEqual([])
  })

  it('as it started before (Outside on every loop) the cutter ran 6 mm into the plate around each hole', () => {
    expect(intoPart(buildContourToolpath(payload('outer')))).toBeGreaterThan(5.9)
  })

  it('the DXF plate: Auto cuts its typed hole Inside', () => {
    const p = payload('auto')
    const moves = buildContourToolpath({ ...p, loopReadings: contourLoopReadings([drawing], 0),
      loops: drawing.loops!.map(l => ({ id: l.id, closed: true, type: l.type, points: l.points })) as LoopData[] })
    const near = moves.filter(m => m.type !== 'rapid' && m.z < 0 && Math.hypot(m.x - 50, m.y - 40) < 10)
    expect(near.length).toBeGreaterThan(0)
    for (const m of near) expect(Math.hypot(m.x - 50, m.y - 40)).toBeCloseTo(3, 1)
  })
})

describe('Contour Auto on the bracket pocket (shop-job QA 11-27)', () => {
  beforeAll(async () => { await ensureClipperReady() })
  // WCS zero on the block top: the pocket floor is at -8, the block bottom at -20
  const payload = (sideOf: ContourSide): ContourWorkerPayload => ({
    opId: 'op', setupId: 'su', tool: { ...flat, material: 'carbide', coating: 'none', notes: '', angleFromAxisDeg: 0 } as Tool,
    params: { side: sideOf, direction: 'climb', geometryId: 'bracket', loopIds: [], tabs: false },
    heights: { clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -20, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 1.5, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
    loops: [pocketWall, island].map(l => ({ id: l.id, closed: true, type: l.type, points: l.points })) as LoopData[],
    loopReadings: contourLoopReadings([bracket], 20),
    wcsOrigin: { x: 0, y: 0, z: 0 },
  } as ContourWorkerPayload)
  /** How deep (mm) the 6 mm cutter reaches into the finished bracket: its walls, the island, or
   *  below the pocket floor. 0 means it never touched the part. */
  const intoBracket = (moves: ReturnType<typeof buildContourToolpath>) => {
    let worst = 0
    for (const m of moves) {
      if (m.type === 'rapid' || m.z >= 0) continue
      const inPocket = m.x > 15 && m.x < 65 && m.y > 15 && m.y < 45
      const toWall = Math.min(m.x - 15, 65 - m.x, m.y - 15, 45 - m.y)              // >0 inside the pocket
      const ix = Math.max(34 - m.x, m.x - 46, 0), iy = Math.max(26 - m.y, m.y - 34, 0)
      const fromIsland = ix > 0 || iy > 0 ? Math.hypot(ix, iy) : -Math.min(m.x - 34, 46 - m.x, m.y - 26, 34 - m.y)
      worst = Math.max(worst, 3 - Math.min(inPocket ? toWall : -1e9, fromIsland), inPocket ? -8 - m.z : 0)
    }
    return worst
  }

  it('cuts the pocket wall Inside and the island Outside, stopping at the pocket floor', () => {
    const notes: string[] = []
    const moves = buildContourToolpath(payload('auto'), undefined, m => notes.push(m))
    const cutting = moves.filter(m => m.type !== 'rapid' && m.z < 0)
    expect(cutting.length).toBeGreaterThan(0)
    expect(intoBracket(moves)).toBeLessThan(0.01)
    expect(Math.min(...cutting.map(m => m.z)), 'never below the pocket floor').toBeCloseTo(-8, 3)
    expect(cutting.some(m => Math.abs(m.x - 18) < 0.05), 'wall cut 3 mm inside it').toBe(true)
    expect(cutting.some(m => Math.abs(m.x - 31) < 0.05), 'island cut 3 mm outside it').toBe(true)
    expect(notes.filter(n => /cuts into the part|no floor/.test(n))).toEqual([])
  })

  it('the view\'s Target end arrow reads where Auto stops (-8), not the end of cut (-20)', async () => {
    const { currentEnd } = await import('../../ui2/toolpath/depthArrowSpec')
    const plan = { target: 'heightPlan.explicitTargetWcsMm', labelKey: 'x', mode: 'explicit_depth', explicit: false }
    const op = (sideOf: ContourSide) => ({ id: 'op', type: 'contour_2d', name: 'Contour 1', toolId: 'flat',
      params: { side: sideOf, geometryId: 'bracket', loopIds: [], direction: 'climb', tabs: false },
      // moves in the machine frame: WCS zero 20 above it
      toolpathMoves: buildContourToolpath(payload(sideOf)).map(m => ({ ...m, z: m.z + 20 })),
      resolvedHeights: { wcs: { top: 0, bottom: -20 }, machine: { top: 20, bottom: 0 } } }) as never
    expect(currentEnd(op('auto'), plan as never)).toBeCloseTo(-8, 3)
    expect(currentEnd(op('outer'), plan as never), 'Outside: the end of cut, as before').toBe(-20)
  })

  it('as it started before (Outside on both, to the block bottom) it cut into the wall and through the floor, and now says so', () => {
    const notes: string[] = []
    const moves = buildContourToolpath(payload('outer'), undefined, m => notes.push(m))
    expect(intoBracket(moves)).toBeGreaterThan(5.9)
    expect(notes.some(n => /^Contour: Outside cuts into the part at /.test(n)), notes.join('\n')).toBe(true)
  })
})

describe('the card says where Auto stops (Heights line)', () => {
  it('the bracket pocket: every loop stops at the floor, -8, not the end of cut -20', () => {
    expect(contourAutoFloors(bracket, [], 20, -20)).toEqual({ floors: [-8], every: true })
  })
  it('the drilled plate (through holes): no floor above the end of cut, the end of cut stands', () => {
    expect(contourAutoFloors(plate, [], 16, -16)).toEqual({ floors: [], every: false })
  })
})
