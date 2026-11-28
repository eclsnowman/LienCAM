// UI M3 lane B2, round 3: the active setup's hold-downs show their keep-out in the 3D view, a
// dashed box round each one grown by its clearance; a hold-down pinned to the
// stock outline is placed where that edge puts it, even before the store's follow has run.
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { Project, Setup, WorkholdingInstance } from '../../types'
import { planBedScene } from '../../ui2/view/bedScene'
import { CNCViewport } from '../../lib/viewport/CNCViewport'

vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined })

const zero = { x: 0, y: 0, z: 0 }
const setup = (id: string): Setup =>
  ({ id, name: id, operations: [], notes: '', wcs: { origin: zero, stockId: 's1' }, stock: {} } as unknown as Setup)
const clamp = (id: string, fraction: number, extra: Partial<WorkholdingInstance> = {}): WorkholdingInstance => ({
  id, definitionId: 'toe', definitionRevision: 1, setupScope: { kind: 'setups', setupIds: ['A'] },
  worldPose: { position: zero, rotation: zero }, jointValuesMm: {},
  placement: { kind: 'boundary', target: { kind: 'stock', id: 's1', loopId: 'outline' }, fraction, normalOffsetMm: 6, yawOffsetDeg: 0,
    lastResolvedWorldPose: { position: zero, rotation: zero } },
  ...extra,
})

function project(): Project {
  return {
    machine: { id: 'm', travel: { x: 600, y: 400, z: 100 } },
    activeSetupId: 'A',
    setups: [setup('A')],
    sceneStock: { mode: 'auto', autoStocks: [], fixedStocks: [] },
    stocks: [{ id: 's1', name: 'Sheet', mode: 'derived', position: zero, bounds: { min: zero, max: { x: 100, y: 50, z: 6 }, size: { x: 100, y: 50, z: 6 } } }],
    geometry: [
      { id: 'toe-shape', name: 'Toe', format: 'stl', position: zero, rotation: zero, workholding: true, hidden: true,
        boundingBox: { min: { x: -10, y: -5, z: 0 }, max: { x: 10, y: 5, z: 4 } } },
    ],
    workholding: {
      definitions: [{ id: 'toe', revision: 1, name: 'Toe clamp', kind: 'clamp',
        components: [{ id: 'body', name: 'Body', geometryId: 'toe-shape', localPose: { position: zero, rotation: zero } }] }],
      instances: [clamp('c1', 0.25, { keepOutMm: 3 }), clamp('c2', 0.75)],
    },
  } as unknown as Project
}

describe('hold-down keep-outs (UI M3 B2)', () => {
  it('outlines each pinned hold-down where its stock edge puts it, grown by its clearance', () => {
    const plan = planBedScene(project())
    // 25 % of the 300 mm outline is (75, 0) on the front edge; 6 mm out is y -6; the 20 x 10 toe
    // sits on the stock top (z 6, 4 tall) and its 3 mm keep-out grows it all round and over the top.
    expect(plan.keepOuts).toEqual([
      { id: 'c1', min: { x: 62, y: -14, z: 6 }, max: { x: 88, y: 2, z: 13 } },
      // 75 % is (25, 50) on the back edge, turned half round to run along it; no clearance.
      { id: 'c2', min: { x: 15, y: 51, z: 6 }, max: { x: 35, y: 61, z: 10 } },
    ].map(k => expect.objectContaining({ id: k.id, min: closeTo(k.min), max: closeTo(k.max) })))
  })

  it('leaves out a hold-down whose eye is off', () => {
    const p = project()
    ;(p as unknown as { hiddenObjects: string[] }).hiddenObjects = ['hold-down:A:c2']
    expect((planBedScene(p).keepOuts ?? []).map(k => k.id)).toEqual(['c1'])
  })

  it('the viewport draws one dashed box per keep-out and takes them away on null', () => {
    const vp = Object.create(CNCViewport.prototype) as CNCViewport
    const workpiece = new THREE.Group()
    Object.assign(vp, {
      partGroups: new Map(), geometry2dGroups: new Map(), fixedStockBoxes: new Map(),
      nestGroups: new Map(), _worldPlaneLoopGroups: new Map(), _geoLocalLoopGroups: new Map(),
      selectableObjects: [], fixturesVisible: true, workpieceGroup: workpiece,
      bedHidden: new Set(), bedCopyGroups: new Map(), bedScene: null,
    })
    vp.setBedScene({ hiddenIds: [], stockIds: null, poses: [], copies: [], keepOuts: [
      { min: { x: 62, y: -14, z: 6 }, max: { x: 88, y: 2, z: 13 } },
      { min: { x: 15, y: 51, z: 6 }, max: { x: 35, y: 61, z: 10 } },
    ] })
    const group = workpiece.children.find(c => c.name === 'bed-keep-outs')
    const lines = group?.children[0] as THREE.LineSegments | undefined
    expect(lines?.material).toBeInstanceOf(THREE.LineDashedMaterial)
    expect(lines?.geometry.getAttribute('position').count).toBe(48)
    vp.setBedScene(null)
    expect(workpiece.children.map(c => c.name)).not.toContain('bed-keep-outs')
  })
})

function closeTo(v: { x: number; y: number; z: number }) {
  return { x: expect.closeTo(v.x, 6), y: expect.closeTo(v.y, 6), z: expect.closeTo(v.z, 6) }
}
