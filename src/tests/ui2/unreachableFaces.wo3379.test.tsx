// @vitest-environment jsdom
// WO-3379: the Setup card's "Show unreachable faces". Through the production surfaces: the setup's
// card the shell shows (its Reach section's switch and count) and the view's own tint call
// (CNCViewport.showUnreachableFaces) on real part meshes in the view's part groups:
//   - a bracket with an undercut and a side hole: the overhang's underside, the wall below it and the
//     side hole are out of reach from the top (3 faces), and only those are tinted;
//   - the Full Suite NEMA17 plate (its own STL from the sample): nothing out of reach, no tint;
//   - off takes every tint away, and nothing in the project changes (view only).
//
// The section and the measure are new; they load through import.meta.glob, so the tree before the
// change fails at an assertion here, not at an import.
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import * as THREE from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ImportedGeometry, Setup } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { CNCViewport } = await import('../../lib/viewport/CNCViewport')

type Measure = typeof import('../../lib/viewport/unreachableFaces')
const MEASURE = import.meta.glob<Measure>('../../lib/viewport/unreachableFaces.ts')
async function measure(): Promise<Measure> {
  const load = MEASURE['../../lib/viewport/unreachableFaces.ts']
  expect(load, 'a measure of the faces a cutter cannot reach exists').toBeDefined()
  return load!()
}

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }

// ── the parts, as the view holds them ──────────────────────────────────────

/** A bracket seen from the side (profile in XZ, 20 mm deep in Y): a 10 mm wide base 15 mm high with a
 *  4 mm side hole through it along Y, and a 20 mm shelf on top overhanging to the right. */
function bracketGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape([[0, 0], [10, 0], [10, 15], [30, 15], [30, 20], [0, 20]].map(([x, y]) => new THREE.Vector2(x, y)))
  const hole = new THREE.Path()
  hole.absarc(5, 7, 2, 0, Math.PI * 2, true)
  shape.holes.push(hole)
  const g = new THREE.ExtrudeGeometry(shape, { depth: 20, bevelEnabled: false, curveSegments: 32 })
  g.rotateX(Math.PI / 2) // the profile's Y becomes height
  return g
}

/** The Full Suite sample's NEMA17 plate, from the STL the sample carries, placed the way the view
 *  places an STL (centred in XY, bottom at its group's origin). */
function plateGeometry(): { geometry: THREE.BufferGeometry; position: { x: number; y: number; z: number } } {
  const sample = JSON.parse(readFileSync('Example Projects/Full Suite.camproject', 'utf8')) as {
    geometry: { id: string; name: string; position: { x: number; y: number; z: number } }[]
    binaries: Record<string, { stl?: string }>
  }
  const plate = sample.geometry.find(g => g.name === 'Plate')!
  const bytes = Buffer.from(sample.binaries[plate.id].stl!, 'base64')
  const geometry = new STLLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  geometry.computeBoundingBox()
  const bb = geometry.boundingBox!
  geometry.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -bb.min.z)
  return { geometry, position: plate.position }
}

function partGroup(id: string, geometry: THREE.BufferGeometry, at = { x: 0, y: 0, z: 0 }): THREE.Group {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial())
  mesh.userData.isBodyPresentationMesh = true
  const group = new THREE.Group()
  group.name = id
  group.position.set(at.x, at.y, at.z)
  group.add(mesh)
  return group
}

type View = InstanceType<typeof CNCViewport> & { showUnreachableFaces?: (ids: readonly string[] | null) => { faces: number; byPart: Record<string, number> } }

/** The view with these parts in it, as window.__cncViewport. */
function viewWith(groups: THREE.Group[]): View {
  const workpieceGroup = new THREE.Group()
  for (const g of groups) workpieceGroup.add(g)
  const vp = Object.assign(Object.create(CNCViewport.prototype), {
    workpieceGroup,
    partGroups: new Map(groups.map(g => [g.name, g])),
    requestRender: () => {},
  }) as View
  Reflect.set(window, '__cncViewport', vp)
  return vp
}

const tints = (group: THREE.Group) => {
  const out: THREE.Mesh[] = []
  group.traverse(o => { if (o.userData.isUnreachableTint === true) out.push(o as THREE.Mesh) })
  return out
}
const tintedTriangles = (group: THREE.Group) => tints(group).reduce((n, m) => n + m.geometry.getAttribute('position').count / 3, 0)

// ── the project: one setup linking the parts ───────────────────────────────

function geo(id: string): ImportedGeometry {
  return {
    id, name: id[0].toUpperCase() + id.slice(1), filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true, ...pose,
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 30, y: 20, z: 20 }, size: { x: 30, y: 20, z: 20 }, center: { x: 15, y: 10, z: 10 } },
  } as ImportedGeometry
}

function job(partIds: string[]) {
  act(() => {
    for (const id of partIds) state().addGeometry(geo(id))
    const setup = {
      id: 'sa', name: 'Setup A', wcs: { label: 'G54' }, stock: {}, operations: [], notes: '',
      partLinks: partIds.map(p => ({ id: `sa-${p}`, partId: p, partKind: 'geometry' as const, pose, turn: 'none' as const })),
    } as unknown as Setup
    useCamStore.setState(st => ({ project: { ...st.project, setups: [setup], activeSetupId: 'sa' } }))
  })
}

/** The Properties card the shell shows for the active setup. */
function renderSetupCard() {
  const card = (registration.propertiesCards ?? []).filter(c => c.workspace === 'setup').sort((a, b) => a.order - b.order).find(c => c.matches(state()))
  expect(card?.kind).toBe('setup')
  const C = card!.Component
  return render(<C />)
}

function reachSwitch(): HTMLElement {
  const section = screen.queryByTestId('setup-card-reach')
  expect(section, 'the setup card has a Reach section').not.toBeNull()
  return within(screen.getByTestId('setup-show-unreachable')).getByRole('checkbox')
}

beforeEach(() => {
  act(() => { state().closeModal(); state().newProject(); state().setWorkspace('cam') })
})
afterEach(() => { cleanup(); Reflect.deleteProperty(window, '__cncViewport') })

describe('WO-3379 the measure', () => {
  it('a bracket with an undercut and a side hole: the shelf underside, the wall under it and the hole (3 faces)', async () => {
    const m = await measure()
    const g = bracketGeometry().toNonIndexed()
    const r = m.unreachableFaces(g.getAttribute('position').array)
    expect(r.faces).toBe(3)
    // every hidden triangle is on one of those three: under the shelf, or on the hole
    const pos = g.getAttribute('position')
    for (let t = 0; t < r.triangles.length; t++) {
      if (!r.triangles[t]) continue
      const xs = [0, 1, 2].map(k => pos.getX(t * 3 + k)), zs = [0, 1, 2].map(k => pos.getZ(t * 3 + k))
      const underShelf = zs.every(z => Math.abs(z - 15) < 1e-6) || xs.every(x => Math.abs(x - 10) < 1e-6)
      const onHole = xs.every(x => x > 2.9 && x < 7.1) && zs.every(z => z > 4.9 && z < 9.1)
      expect(underShelf || onHole, `triangle ${t} is under the shelf or on the hole`).toBe(true)
    }
  })

  it('a plain block: its bottom (a through cut frees it) and its walls and top are all in reach', async () => {
    const m = await measure()
    const g = new THREE.BoxGeometry(20, 10, 5).translate(0, 0, 2.5).toNonIndexed()
    expect(m.unreachableFaces(g.getAttribute('position').array).faces).toBe(0)
  })
})

describe('WO-3379 in the Setup card and the view', () => {
  it('on: the bracket counts 3 faces out of reach from the top and only they are tinted; the plate counts none', async () => {
    await measure()
    const bracket = partGroup('bracket', bracketGeometry())
    const p = plateGeometry()
    const plate = partGroup('plate', p.geometry, p.position)
    viewWith([bracket, plate])
    job(['bracket', 'plate'])
    renderSetupCard()
    expect(reachSwitch().getAttribute('aria-checked') ?? String((reachSwitch() as HTMLInputElement).checked)).not.toBe('true')
    expect(tints(bracket)).toHaveLength(0)
    const before = JSON.stringify(state().project)
    act(() => { fireEvent.click(reachSwitch()) })
    // Owner 2026-11-07 9:45 AM Central: one short line and hover explanation.
    expect(screen.getByTestId('setup-card-reach').textContent).toBe('3 faces need another side')
    expect(screen.getByTestId('setup-card-reach').getAttribute('data-tooltip')).toContain('undercuts')
    expect(tintedTriangles(bracket)).toBeGreaterThan(0)
    expect(tints(plate), 'the NEMA17 plate has nothing out of reach: no tint').toHaveLength(0)
    expect(JSON.stringify(state().project), 'view only: the project is unchanged').toBe(before)
  })

  it('the NEMA17 plate alone: no Reach row and no tint', async () => {
    await measure()
    const p = plateGeometry()
    const plate = partGroup('plate', p.geometry, p.position)
    viewWith([plate])
    job(['plate'])
    renderSetupCard()
    // Owner 2026-11-07: render nothing when every face is reachable.
    expect(screen.queryByTestId('setup-card-reach')).toBeNull()
    expect(tints(plate)).toHaveLength(0)
  })

  it('off takes the tint away and keeps the short toggle line', async () => {
    await measure()
    const bracket = partGroup('bracket', bracketGeometry())
    viewWith([bracket])
    job(['bracket'])
    renderSetupCard()
    if ((reachSwitch() as HTMLInputElement).checked !== true) act(() => { fireEvent.click(reachSwitch()) })
    expect(tints(bracket).length).toBeGreaterThan(0)
    act(() => { fireEvent.click(reachSwitch()) })
    expect(tints(bracket)).toHaveLength(0)
    expect(screen.getByTestId('setup-card-reach').textContent).toBe('3 faces need another side')
  })
})
