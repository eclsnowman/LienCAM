// @vitest-environment jsdom
//
// Beta QA 11-27: Find holes lands each hole as a lone circle typed 'contour'. A new Contour on those
// circles (fix_plate_holes.step: Drill > Find holes, then Contour on the part) started on Outside and
// cut a ring outside every hole, top to bottom of the plate (the 6 mm cutter's centre 8 mm from a Ø10
// hole's centre). The owner (11-27): the side starts on what the geometry says, and the person can always
// flip it. A Contour whose loops are all holes starts on Inside; the person's pick is kept.
import { act } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, Setup, Tool } from '../../types'
import type { ContourWorkerPayload, LoopData } from '../../lib/cam/types'
import { buildContourToolpath } from '../../lib/cam/contour2d'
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
// as Find holes lands them on fix_plate_holes.step: CCW circles typed 'contour', each linked from the layer's holes
const HOLES = [{ id: 'p~a', cx: 20, cy: 20, d: 10 }, { id: 'p~b', cx: 50, cy: 20, d: 6 }, { id: 'p~c', cx: 80, cy: 20, d: 6 }]
const scan = { id: 'scan', name: 'Holes', color: '#888', visible: true, derived: true,
  holes: HOLES.map(h => ({ center: [h.cx, h.cy], diameter: h.d, topZ: 16, loopId: h.id })) } as unknown as Layer2D
const circles = HOLES.map(h => ({ id: h.id, closed: true, type: 'contour', area: Math.PI * h.d * h.d / 4, layerId: scan.id, points: ring(h.cx, h.cy, h.d / 2) })) as Loop2D[]
const plate = { id: 'plate', name: 'fix_plate_holes', loaded: true, type: 'brep', format: 'step', position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 }, layers2d: [scan], loops: circles, loopsVersion: 1 } as unknown as ImportedGeometry
const outline = { id: 'd~outline', closed: true, type: 'contour', area: 8000, layerId: 'l0',
  points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }] } as Loop2D
const drawnHole = { id: 'd~hole', closed: true, type: 'hole', area: 113, layerId: 'l0', points: ring(50, 40, 6).reverse() } as Loop2D
const drawing = { id: 'drawing', name: 'Drawing', loaded: true, type: 'dxf', format: 'dxf', position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 }, layers2d: [], loops: [outline, drawnHole], loopsVersion: 1 } as unknown as ImportedGeometry

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 16 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, geometry: [plate, drawing] } })
})

const side = () => (card.useOperationCreateTarget.getState()!.draft.params as { side?: string }).side
const newContourOn = (geometryId: string) => {
  act(() => card.requestOperationCreate('contour_2d'))
  act(() => card.editLiveDraft('toolId', 'flat'))
  act(() => card.editLiveDraft('params.geometryId', geometryId))
}

describe('Contour on holes from Find holes starts on Inside', () => {
  it('all the found holes (All loops) start on Inside, and the saved Contour keeps it', () => {
    act(() => card.requestOperationCreate('contour_2d'))
    expect(side(), 'no geometry yet: the usual start').toBe('outer')
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    expect(side()).toBe('inner')
    let result: ReturnType<typeof card.createFromDraft> | undefined
    act(() => { result = card.createFromDraft(card.useOperationCreateTarget.getState()!) })
    expect(result?.ok, JSON.stringify(result)).toBe(true)
    const saved = useCamStore.getState().project.setups[0].operations[0]
    expect((saved.params as { side: string }).side).toBe('inner')
    expect(saved, 'the draft-only mark is never saved').not.toHaveProperty(card.CONTOUR_SIDE_BY_USER)
  })

  it('the person can flip it to Outside, and picking loops afterwards keeps their choice', () => {
    newContourOn('plate')
    act(() => card.editLiveDraft('params.side', 'outer'))
    act(() => card.selectLiveDraftLoops(['p~a']))
    expect(side()).toBe('outer')
  })

  it('an outline alone starts on Outside, with its holes on Auto (P4-143); its hole alone starts on Inside', () => {
    newContourOn('drawing')
    expect(side()).toBe('auto')
    act(() => card.selectLiveDraftLoops([drawnHole.id]))
    expect(side()).toBe('inner')
    act(() => card.selectLiveDraftLoops([outline.id]))
    expect(side()).toBe('outer')
  })
})

describe('Contour Inside on the found holes', () => {
  beforeAll(async () => { await ensureClipperReady() })
  const payload = (sideOf: 'outer' | 'inner'): ContourWorkerPayload => ({
    opId: 'op', setupId: 'su', tool: { ...flat, material: 'carbide', coating: 'none', notes: '', angleFromAxisDeg: 0 } as Tool,
    params: { side: sideOf, direction: 'climb', geometryId: 'plate', loopIds: [], tabs: false },
    heights: { clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -4, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 1.5, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
    loops: circles.map(l => ({ id: l.id, closed: true, type: l.type, points: l.points })) as LoopData[],
    wcsOrigin: { x: 0, y: 0, z: 0 },
  } as ContourWorkerPayload)
  /** Farthest a cutting move strays from the hole centre it is nearest, over holes of this diameter. */
  const reach = (moves: ReturnType<typeof buildContourToolpath>) => Math.max(...moves.filter(m => m.type !== 'rapid' && m.z < 0)
    .map(m => Math.min(...HOLES.map(h => Math.hypot(m.x - h.cx, m.y - h.cy)))))

  it('cuts inside the Ø10 hole only, and says the Ø6 holes are too small for the 6 mm cutter', () => {
    const notes: string[] = []
    const inside = buildContourToolpath(payload('inner'), undefined, m => notes.push(m))
    expect(reach(inside), 'cutter centre stays at hole radius minus the cutter radius').toBeCloseTo(2, 1)
    expect(notes.filter(n => /too small/.test(n))).toEqual(['Contour: not cut, too small for the Ø6 mm cutter inside: a 6 mm loop × 2.'])
  })

  it('as the side started before (Outside) the cutter ran outside every hole, into the part', () => {
    expect(reach(buildContourToolpath(payload('outer')))).toBeGreaterThan(5)
  })
})
