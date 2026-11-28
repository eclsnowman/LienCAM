// @vitest-environment jsdom
//
// WO-3348: offer to stand an imported part up - never automatic. Drives the
// PRODUCTION import entry (importGeometryFile) for STEP and STL against the real
// store; only the viewport (the global __cncViewport handle) is a stub that
// serves the part's world triangles in its current pose, the way
// CNCViewport.collectWorldPositions does.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({ cacheSTL: vi.fn(async () => {}) }))

const THREE = await import('three')
const { useCamStore } = await import('../../store')
const { importGeometryFile, applyStandUp, standUpOfferFor } = await import('../../lib/import/importGeometryFile')
const { readStepExporterUp } = await import('../../lib/import/stepAttributes')
const { decideStandUp, flatAreaBuckets, scanFlatFaces, standUpPose } = await import('../../lib/import/standUpOffer')
const { createElement } = await import('react')
const { render, screen, cleanup, fireEvent, act } = await import('@testing-library/react')
const { BottomConsole } = await import('../../components/panels/BottomConsole')

type Vec3 = { x: number; y: number; z: number }

/** Local-frame triangles of an axis-aligned box from the origin to `s`. */
function boxTriangles(s: Vec3): number[] {
  const c = (i: number) => [(i & 1) * s.x, ((i >> 1) & 1) * s.y, ((i >> 2) & 1) * s.z]
  // Outward-wound quads as corner indices (bit0 = x, bit1 = y, bit2 = z).
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
  const out: number[] = []
  for (const [a, b, cc, d] of quads) out.push(...c(a), ...c(b), ...c(cc), ...c(a), ...c(cc), ...c(d))
  return out
}

/** A viewport stub whose parts hold local triangles and follow setPartTransform. */
function installViewport() {
  const parts = new Map<string, { local: number[]; position: Vec3; rotation: Vec3 }>()
  let nextLocal: number[] = []
  const vp = {
    setNext(local: number[]) { nextLocal = local },
    async addSTL(_b: ArrayBuffer, id: string) {
      parts.set(id, { local: nextLocal, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } })
      const n = nextLocal
      const axis = (k: number) => n.filter((_, i) => i % 3 === k)
      const min = { x: Math.min(...axis(0)), y: Math.min(...axis(1)), z: Math.min(...axis(2)) }
      const max = { x: Math.max(...axis(0)), y: Math.max(...axis(1)), z: Math.max(...axis(2)) }
      return { min, max }
    },
    addBrepPart(id: string) {
      parts.set(id, { local: nextLocal, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } })
    },
    collectWorldPositions(id: string): Float32Array | null {
      const p = parts.get(id)
      if (!p) return null
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(p.position.x, p.position.y, p.position.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(
          THREE.MathUtils.degToRad(p.rotation.x), THREE.MathUtils.degToRad(p.rotation.y), THREE.MathUtils.degToRad(p.rotation.z))),
        new THREE.Vector3(1, 1, 1),
      )
      const out = new Float32Array(p.local.length)
      const v = new THREE.Vector3()
      for (let i = 0; i < p.local.length; i += 3) {
        v.set(p.local[i], p.local[i + 1], p.local[i + 2]).applyMatrix4(m)
        out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z
      }
      return out
    },
    setPartTransform: vi.fn((id: string, position: Vec3, rotation: Vec3) => {
      const p = parts.get(id)
      if (p) { p.position = position; p.rotation = rotation }
    }),
  }
  ;(window as unknown as Record<string, unknown>).__cncViewport = vp
  return vp
}

function stepText(originatingSystem: string): string {
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('plate'),'2;1');",
    `FILE_NAME('plate.step','2026-11-01T10:00:00',(''),(''),'${originatingSystem}','${originatingSystem}','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    'ENDSEC;',
    'DATA;',
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n')
}

// A 100 x 60 plate, 10 thick. Drawn Y up it is thin in Y (on its side); Z up thin in Z.
const ON_SIDE = { x: 100, y: 10, z: 60 }
const UPRIGHT = { x: 100, y: 60, z: 10 }

/** STEP import with importBrepGeometry stubbed to land one row + the part in the viewport. */
async function importStep(vp: ReturnType<typeof installViewport>, header: string, box: Vec3) {
  vp.setNext(boxTriangles(box))
  const file = new File([stepText(header)], 'plate.step')
  let id = ''
  await importGeometryFile(file, {
    addGeometry: vi.fn(),
    importBrepGeometry: async () => {
      id = crypto.randomUUID()
      vp.addBrepPart(id)
      const geo: ImportedGeometry = {
        id, name: 'plate', filename: 'plate.step', type: 'brep', format: 'step',
        boundingBox: { min: { x: 0, y: 0, z: 0 }, max: box, size: box, center: { x: box.x / 2, y: box.y / 2, z: box.z / 2 } },
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
      } as ImportedGeometry
      useCamStore.getState().addGeometry(geo)
    },
  })
  return id
}

/** P11-1: one real binary triangle; an empty STL is now refused before the (stubbed) reader. */
function oneTriangleStl(): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(134))
  view.setUint32(80, 1, true)
  ;[1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, k) => view.setFloat32(96 + k * 4, v, true))
  return view.buffer
}

async function importStl(vp: ReturnType<typeof installViewport>, box: Vec3) {
  vp.setNext(boxTriangles(box))
  const before = new Set(useCamStore.getState().project.geometry.map(g => g.id))
  await importGeometryFile(new File([oneTriangleStl()], 'plate.stl'), {
    importBrepGeometry: vi.fn(),
    addGeometry: (geo) => useCamStore.getState().addGeometry(geo),
  })
  return useCamStore.getState().project.geometry.find(g => !before.has(g.id))!.id
}

const importNotes = () => useCamStore.getState().consoleEvents
  .filter(e => e.source === 'import' && e.severity === 'info').map(e => e.message)

beforeEach(() => {
  useCamStore.setState({ consoleEvents: [], consoleReadThroughId: 0 })
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [] } }))
  useCamStore.setState({ promptAndApplyImportStockChoice: vi.fn(async () => undefined) } as never)
})

describe('WO-3348 STEP header exporter', () => {
  it('reads the Y-up exporter signature as Y up and anything else as unknown', () => {
    const enc = (s: string) => new TextEncoder().encode(s)
    expect(readStepExporterUp(enc(stepText('SwSTEP 2.0')))).toEqual({ up: 'y' })
    // The program's name with a space in the originating-system field reads the same.
    expect(readStepExporterUp(enc(stepText('Solid Works 2024')))).toEqual({ up: 'y' })
    expect(readStepExporterUp(enc(stepText('Open CASCADE STEP processor 7.8')))).toEqual({ up: 'unknown' })
    expect(readStepExporterUp(enc('solid plate\nendsolid'))).toEqual({ up: 'unknown' })
  })
})

describe('WO-3348 the decision', () => {
  const on = flatAreaBuckets(boxTriangles(ON_SIDE))
  const up = flatAreaBuckets(boxTriangles(UPRIGHT))
  it('buckets the flat area: the side-lying plate has its big faces on +/-Y', () => {
    expect(on.downY).toBeCloseTo(6000)
    expect(on.upY).toBeCloseTo(6000)
    expect(on.downZ).toBeCloseTo(1000)
    expect(up.downZ).toBeCloseTo(6000)
  })
  it('Y-up exporter + on its side -> offer; Y-up + standing on Z -> note; unknown on its back -> note; upright unknown -> nothing', () => {
    expect(decideStandUp('p', { up: 'y' }, on).kind).toBe('offer')
    expect(decideStandUp('p', { up: 'y' }, up).kind).toBe('note')
    expect(decideStandUp('p', { up: 'unknown' }, on).kind).toBe('note')
    expect(decideStandUp('p', { up: 'unknown' }, up).kind).toBe('none')
    expect(decideStandUp('p', { up: 'y' }, null).kind).toBe('none')
  })
  it('the stand-up pose turns -Y down and rests the part on Z 0', () => {
    // World triangles of the box placed at (5, 7, 3) with no rotation.
    const world = boxTriangles(ON_SIDE).map((v, i) => v + [5, 7, 3][i % 3])
    const pose = standUpPose(world, { x: 5, y: 7, z: 3 }, { x: 0, y: 0, z: 0 }, 90)
    expect(pose.rotation).toEqual({ x: 90, y: 0, z: 0 })
    // About the part origin, local y in [0,10] becomes z in [0,10]: it rests on 0.
    expect(pose.position).toEqual({ x: 5, y: 7, z: 0 })
  })
})

describe('WO-3348 at import (production entry)', () => {
  it('Y-up exporter STEP lying on its side -> one info line, an offer, the part not turned', async () => {
    const vp = installViewport()
    const id = await importStep(vp, 'SwSTEP 2.0', ON_SIDE)
    expect(standUpOfferFor(id)?.buttonLabel).toBe('Stand it up (Y up -> Z up)')
    expect(importNotes()).toEqual(['"plate" came from a program that draws Y up (its file header says so), and it is lying on its side.'])
    const geo = useCamStore.getState().project.geometry.find(g => g.id === id)!
    expect(geo.rotation).toEqual({ x: 0, y: 0, z: 0 })
    expect(vp.setPartTransform).not.toHaveBeenCalled()
  })

  it('Z-up part from an unknown exporter -> nothing said, no offer', async () => {
    const vp = installViewport()
    const id = await importStep(vp, 'Open CASCADE STEP processor 7.8', UPRIGHT)
    expect(standUpOfferFor(id)).toBeUndefined()
    expect(importNotes()).toEqual([])
  })

  it('Y-up header but the shape stands on Z -> a note only', async () => {
    const vp = installViewport()
    const id = await importStep(vp, 'SwSTEP 2.0', UPRIGHT)
    expect(standUpOfferFor(id)).toBeUndefined()
    expect(importNotes()).toEqual(['"plate" came from a program that draws Y up (its file header says so), but it already stands on Z - left as imported.'])
  })

  it('STL (unknown exporter) on its back -> a note only, never the button', async () => {
    const vp = installViewport()
    const id = await importStl(vp, ON_SIDE)
    expect(standUpOfferFor(id)).toBeUndefined()
    expect(importNotes()).toEqual(['"plate" looks like it lies on its back (Y up) - rotate it +90° about X if it should stand.'])
  })

  it('apply turns it up in one undo step; undo puts it back exactly', async () => {
    const vp = installViewport()
    const id = await importStep(vp, 'SwSTEP 2.0', ON_SIDE)
    const before = JSON.stringify(useCamStore.getState().project.geometry)
    expect(applyStandUp(id)).toBe(true)
    const geo = useCamStore.getState().project.geometry.find(g => g.id === id)!
    expect(geo.rotation).toEqual({ x: 90, y: 0, z: 0 })
    expect(geo.position.z).toBe(0)
    expect(vp.setPartTransform).toHaveBeenCalledWith(id, geo.position, geo.rotation)
    // Lowest world point now rests on Z 0; its 10 mm thickness (was Y) is now Z,
    // so the 100 x 60 face is the one it sits on.
    const world = vp.collectWorldPositions(id)!
    const zs = Array.from(world).filter((_, i) => i % 3 === 2)
    expect(Math.min(...zs)).toBeCloseTo(0)
    expect(Math.max(...zs)).toBeCloseTo(10)
    // The offer is spent.
    expect(standUpOfferFor(id)).toBeUndefined()
    useCamStore.getState().undo()
    expect(JSON.stringify(useCamStore.getState().project.geometry)).toBe(before)
  })

  it('ignoring the offer changes nothing; a part moved after import is not turned', async () => {
    const vp = installViewport()
    const id = await importStep(vp, 'SwSTEP 2.0', ON_SIDE)
    const before = JSON.stringify(useCamStore.getState().project.geometry)
    await new Promise(r => setTimeout(r, 0))
    expect(JSON.stringify(useCamStore.getState().project.geometry)).toBe(before)
    useCamStore.getState().updateGeometryTransform(id, { x: 20, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })
    const moved = JSON.stringify(useCamStore.getState().project.geometry)
    expect(applyStandUp(id)).toBe(false)
    expect(JSON.stringify(useCamStore.getState().project.geometry)).toBe(moved)
  })
})

describe('WO-3348 one flat-face scan (Settle and the offer)', () => {
  /** Settle's cluster loop as it stood before WO-3348 (CNCViewport.settleToFloor
   *  at 72d79722), over the same world triangles: the oracle the shared scan must match. */
  function oldSettleNormal(world: ArrayLike<number>): Vec3 | null {
    const clusters = new Map<string, { normal: InstanceType<typeof THREE.Vector3>; area: number }>()
    for (let o = 0; o + 8 < world.length; o += 9) {
      const a = new THREE.Vector3(world[o], world[o + 1], world[o + 2])
      const b = new THREE.Vector3(world[o + 3], world[o + 4], world[o + 5])
      const c = new THREE.Vector3(world[o + 6], world[o + 7], world[o + 8])
      const cross = b.clone().sub(a).cross(c.clone().sub(a))
      const area = cross.length() / 2
      const n = cross.normalize()
      const key = `${Math.round(n.x * 10)},${Math.round(n.y * 10)},${Math.round(n.z * 10)}`
      if (!clusters.has(key)) clusters.set(key, { normal: n.clone(), area: 0 })
      clusters.get(key)!.area += area
    }
    let best: Vec3 | null = null
    let bestArea = 0
    clusters.forEach(({ normal, area }) => { if (area > bestArea) { bestArea = area; best = { x: normal.x, y: normal.y, z: normal.z } } })
    return best
  }

  it('picks the face Settle always picked, on a box and on a turned, tessellated part', () => {
    const box = boxTriangles({ x: 100, y: 10, z: 60 })
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.3, -0.7, 1.1))
    const turned: number[] = []
    const v = new THREE.Vector3()
    // A lumpy part: the box plus a fan of small facets, all rotated off-axis.
    const lumpy = [...box]
    for (let k = 0; k < 24; k++) {
      const t0 = (k / 24) * Math.PI * 2, t1 = ((k + 1) / 24) * Math.PI * 2
      lumpy.push(50, 5, 70, 50 + 20 * Math.cos(t0), 5 + 20 * Math.sin(t0), 60, 50 + 20 * Math.cos(t1), 5 + 20 * Math.sin(t1), 60)
    }
    for (let i = 0; i < lumpy.length; i += 3) {
      v.set(lumpy[i], lumpy[i + 1], lumpy[i + 2]).applyMatrix4(m)
      turned.push(v.x, v.y, v.z)
    }
    for (const world of [box, turned]) {
      const want = oldSettleNormal(world)!
      const got = scanFlatFaces(world).largest!.normal
      expect(got.x).toBeCloseTo(want.x, 12)
      expect(got.y).toBeCloseTo(want.y, 12)
      expect(got.z).toBeCloseTo(want.z, 12)
    }
    // The same pass gives the offer its buckets.
    const scan = scanFlatFaces(box)
    expect(scan.downY).toBeCloseTo(flatAreaBuckets(box).downY)
  })

  it('Settle (CNCViewport.settleToFloor) runs on scanFlatFaces, not its own loop', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('src/lib/viewport/CNCViewport.ts', 'utf8')
    const settle = src.slice(src.indexOf('  settleToFloor(id: string) {'), src.indexOf('  // ---- Selection ----'))
    expect(settle).toContain('scanFlatFaces(positions)')
    expect(settle).not.toContain('clusters')
  })
})

describe('WO-3348 the button on the import console line', () => {
  it('the offer line carries the stand-up button; a note line carries none', async () => {
    const vp = installViewport()
    const id = await importStep(vp, 'SwSTEP 2.0', ON_SIDE)
    const offerLine = useCamStore.getState().consoleEvents.find(e => e.source === 'import' && e.severity === 'info')!
    expect(offerLine.action).toEqual({ kind: 'stand-up', label: 'Stand it up (Y up -> Z up)', geometryId: id })
    // Plain data: the line still clones into a diagnostics record.
    expect(structuredClone(offerLine)).toEqual(offerLine)
    useCamStore.setState({ consoleEvents: [] })
    await importStl(vp, ON_SIDE)
    expect(useCamStore.getState().consoleEvents.filter(e => e.action)).toEqual([])
  })

  it('one click on the console button stands the part up (one undo step) and the button goes', async () => {
    const vp = installViewport()
    const id = await importStep(vp, 'SwSTEP 2.0', ON_SIDE)
    const before = JSON.stringify(useCamStore.getState().project.geometry)
    try {
      render(createElement(BottomConsole))
      const offerLine = useCamStore.getState().consoleEvents.find(e => e.action)!
      // The offer is the latest line, so its button sits on the collapsed strip.
      const button = screen.getByTestId(`console-strip-action-${offerLine.id}`)
      expect(button.textContent).toBe('Stand it up (Y up -> Z up)')
      expect(screen.getByTestId('console-strip').getAttribute('aria-expanded')).toBe('false')
      act(() => { fireEvent.click(button) })
      // The click turned the part and did not toggle the strip.
      expect(screen.getByTestId('console-strip').getAttribute('aria-expanded')).toBe('false')
      const geo = useCamStore.getState().project.geometry.find(g => g.id === id)!
      expect(geo.rotation).toEqual({ x: 90, y: 0, z: 0 })
      expect(vp.setPartTransform).toHaveBeenCalledTimes(1)
      expect(screen.queryByTestId(`console-strip-action-${offerLine.id}`)).toBeNull()
      // Expanded: the offer line no longer shows a button either.
      act(() => { fireEvent.click(screen.getByTestId('console-strip')) })
      expect(screen.queryByTestId(`console-action-${offerLine.id}`)).toBeNull()
      act(() => { useCamStore.getState().undo() })
      expect(JSON.stringify(useCamStore.getState().project.geometry)).toBe(before)
    } finally {
      cleanup()
    }
  })
})
