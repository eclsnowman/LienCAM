// Owner 11-05: "I imported two parts and they still ended up on top of each other. I thought they
// were going 10 mm from the bounding box to the right ... If the parts start running off the right
// side of the bed, circle back and start placing them into an XY pattern grid instead of a line."
// (known gap S4). Two causes, both pinned here:
//  - Setup A, made by the first import, keeps its own part list and draws each part at its link's
//    pose. The 10 mm slide moved the part's row only, so the part was still drawn on top.
//  - A setup without its own list holds every part of its stock, the import's included, the moment
//    it joins: the import counted as "already in the setup" and was never placed.
// And the owner's gizmo report: a drop in such a setup moves the part's row and its link together.
import { beforeEach, describe, expect, it } from 'vitest'
import type { ImportedGeometry, Project, Setup, WorkholdingDefinition, WorkholdingInstance } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const wf = await import('../../ui2/setup/setupWorkflow')
const { commitPartDrop, placeLinkedPart } = await import('../../ui2/setup/partDrop')
const { planBedScene } = await import('../../ui2/view/bedScene')
const wfLinks = await import('../../lib/project/beds')

// A STEP solid, 60 x 40 x 20, its own box from 0,0,0 (the importer seats it so).
const solid = (id: string, w = 60, d = 40): ImportedGeometry => ({
  id, name: id, filename: `${id}.step`, type: 'mesh', format: 'step', loaded: true,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: w, y: d, z: 20 }, size: { x: w, y: d, z: 20 }, center: { x: w / 2, y: d / 2, z: 10 } },
} as unknown as ImportedGeometry)

const state = () => useCamStore.getState()
const project = (): Project => state().project
const active = (): Setup => project().setups.find(s => s.id === project().activeSetupId)!

/** The box the view draws a part in: the bed scene's pose for it (else its own) plus its size. */
function drawn(id: string): { minX: number; maxX: number; minY: number; maxY: number } {
  const g = project().geometry.find(r => r.id === id)!
  const pose = planBedScene(project()).poses.find(p => p.id === id)
  const at = pose?.position ?? g.position
  return { minX: at.x, maxX: at.x + g.boundingBox.size.x, minY: at.y, maxY: at.y + g.boundingBox.size.y }
}
const overlap = (a: ReturnType<typeof drawn>, b: ReturnType<typeof drawn>) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY

function importSolid(id: string, w = 60, d = 40): void {
  state().addGeometry(solid(id, w, d))
  wf.placeImportedParts([{ partId: id, partKind: 'geometry' }])
}

function setTravel(x: number, y: number): void {
  useCamStore.setState(s => ({ project: { ...s.project, machine: { ...s.project.machine, travel: { ...s.project.machine.travel, x, y } } } }))
}

beforeEach(() => { state().newProject(); setTravel(1000, 1000) })

describe('S4 imports land clear of each other, in a line, then a grid', () => {
  it('three STEP imports into Setup A are drawn in a line, 10 mm apart, none on another', () => {
    importSolid('a'); importSolid('b'); importSolid('c')
    expect(project().setups).toHaveLength(1)
    expect(Array.isArray(active().partLinks)).toBe(true)
    const [a, b, c] = ['a', 'b', 'c'].map(drawn)
    expect(b.minX).toBeCloseTo(a.maxX + wf.IMPORT_GAP_MM, 6)
    expect(c.minX).toBeCloseTo(b.maxX + wf.IMPORT_GAP_MM, 6)
    expect(overlap(a, b) || overlap(b, c) || overlap(a, c)).toBe(false)
  })

  it('the drawn part and its row agree: the auto stock wraps where the part is drawn', () => {
    importSolid('a'); importSolid('b')
    const row = project().geometry.find(g => g.id === 'b')!
    expect(drawn('b').minX).toBeCloseTo(row.position.x, 6)
  })

  it('on a small bed the third import starts a second row, 10 mm past the first row', () => {
    // a 300 mm bed centred on the origin: +X edge at 150 (a 0-60, b 70-130, c would end at 200)
    setTravel(300, 400)
    importSolid('a'); importSolid('b'); importSolid('c')
    const [a, b, c] = ['a', 'b', 'c'].map(drawn)
    expect(b.minX).toBeCloseTo(a.maxX + wf.IMPORT_GAP_MM, 6)
    expect(c.minX).toBeCloseTo(a.minX, 6)
    expect(c.minY).toBeCloseTo(Math.max(a.maxY, b.maxY) + wf.IMPORT_GAP_MM, 6)
    expect(overlap(a, c) || overlap(b, c)).toBe(false)
  })

  it('no room left: the part is still placed (past the edge) and the console says so', () => {
    setTravel(100, 60)
    importSolid('a'); importSolid('b')
    const [a, b] = ['a', 'b'].map(drawn)
    expect(overlap(a, b)).toBe(false)
    const said = state().consoleEvents.filter(e => e.source === 'import' && e.severity === 'warning').map(e => e.message)
    expect(said.some(m => /No room left on the bed/.test(m))).toBe(true)
  })

  it('an import into a setup without its own part list is placed beside the parts already there', () => {
    importSolid('a')
    // the setup forgets its own list: it holds every part of its stock
    useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, partLinks: undefined })) } }))
    importSolid('b')
    expect(drawn('b').minX).toBeCloseTo(drawn('a').maxX + wf.IMPORT_GAP_MM, 6)
  })
})

describe('Owner 11-05: a gizmo drop in Setup A moves the part, not only the gizmo', () => {
  it('the drop moves the drawn part and its row together, as one undo step', () => {
    importSolid('a'); importSolid('b')
    const before = drawn('b')
    const history = state().projectHistory.length
    commitPartDrop('b', { position: { x: before.minX, y: before.minY + 25, z: 0 }, rotation: { x: 0, y: 0, z: 0 } })
    expect(drawn('b').minY).toBeCloseTo(before.minY + 25, 6)
    expect(project().geometry.find(g => g.id === 'b')!.position.y).toBeCloseTo(before.minY + 25, 6)
    expect(state().projectHistory.length).toBe(history + 1)
    state().undo()
    expect(drawn('b').minY).toBeCloseTo(before.minY, 6)
  })

  it('a turn from Rotate is kept by the link too', () => {
    importSolid('a')
    commitPartDrop('a', { position: { x: drawn('a').minX, y: drawn('a').minY, z: 0 }, rotation: { x: 0, y: 0, z: 90 } })
    expect(planBedScene(project()).poses.find(p => p.id === 'a')!.rotation.z).toBeCloseTo(90, 6)
  })

  it('the part card\'s X / Y / Z and Turn move the row with the link (the stock follows what the card shows)', () => {
    importSolid('a'); importSolid('b')
    const link = active().partLinks!.find(l => l.partId === 'b')!
    const row = () => project().geometry.find(g => g.id === 'b')!
    const x0 = row().position.x
    const history = state().projectHistory.length
    placeLinkedPart(active().id, link.id, { position: { ...link.pose.position, x: link.pose.position.x + 40 }, rotation: { ...link.pose.rotation } })
    expect(row().position.x).toBeCloseTo(x0 + 40, 6)
    expect(drawn('b').minX).toBeCloseTo(x0 + 40, 6)
    expect(state().projectHistory.length).toBe(history + 1)
    const now = active().partLinks!.find(l => l.id === link.id)!
    placeLinkedPart(active().id, link.id, { position: { ...now.pose.position }, rotation: { ...now.pose.rotation, z: 90 } })
    expect(row().rotation.z).toBeCloseTo(90, 6)
  })

  it('A-15: on a setup without its own part list the card still moves the part\'s row (what the auto stock wraps)', () => {
    importSolid('a')
    useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(x => ({ ...x, partLinks: undefined })) } }))
    const { partLinksOf } = wfLinks
    const link = partLinksOf(project(), active()).find(l => l.partId === 'a')!
    const x0 = project().geometry.find(g => g.id === 'a')!.position.x
    placeLinkedPart(active().id, link.id, { position: { ...link.pose.position, x: link.pose.position.x + 30 }, rotation: { ...link.pose.rotation } })
    expect(project().geometry.find(g => g.id === 'a')!.position.x).toBeCloseTo(x0 + 30, 6)
  })

})

// Owner 11-14: "If the vice is the datum, and we mate the stock to the vice, then the part CANNOT
// MOVE ... whatever is the anchor needs to stay anchored" and "we should not fail silently".
describe('Owner 11-14: a vise anchors the stock seated in it', () => {
  async function seatedInVise() {
    const { setupStock, stockBox, gearFaces } = await import('../../lib/workholding/stockSeat')
    importSolid('a')
    const box0 = stockBox(setupStock(project(), active().id)!)
    // A one-body vise whose +X face sits on the stock's -X side.
    const body = { ...solid('vise-body', 8, 40), workholding: true,
      boundingBox: { min: { x: -4, y: -20, z: 0 }, max: { x: 4, y: 20, z: 20 }, size: { x: 8, y: 40, z: 20 }, center: { x: 0, y: 0, z: 10 } } } as unknown as ImportedGeometry
    state().addGeometry(body)
    const at = { x: box0.min.x - 4, y: (box0.min.y + box0.max.y) / 2, z: box0.min.z }
    const def: WorkholdingDefinition = { id: 'def', revision: 1, name: 'Test vise', kind: 'vise', components: [{ id: 'fixed', name: 'Fixed', geometryId: 'vise-body', localPose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } } }] }
    const inst: WorkholdingInstance = { id: 'vise-1', definitionId: 'def', definitionRevision: 1, setupScope: { kind: 'all' }, worldPose: { position: at, rotation: { x: 0, y: 0, z: 0 } }, jointValuesMm: {} }
    useCamStore.setState(s => ({ project: { ...s.project, workholding: { definitions: [def], instances: [inst] } } }))
    expect(gearFaces(project(), vise(), active().id).some(f => f.id === 'fixed:px')).toBe(true)
    return { at, stock: () => stockBox(setupStock(project(), active().id)!), box0 }
  }
  const vise = () => project().workholding!.instances[0]
  const said = () => state().consoleEvents.filter(e => e.source === 'workholding' && e.severity === 'warning').map(e => e.message)

  it('the Placed boxes move nothing and the console names the vise', async () => {
    const { at, box0, stock } = await seatedInVise()
    const before = project(), history = state().projectHistory.length
    const link = wfLinks.partLinksOf(project(), active()).find(l => l.partId === 'a')!
    expect(placeLinkedPart(active().id, link.id, { position: { ...link.pose.position, x: link.pose.position.x + 30 }, rotation: { ...link.pose.rotation } })).toBe(false)
    expect(project()).toBe(before)
    expect(state().projectHistory.length).toBe(history)
    expect(stock()).toEqual(box0)
    expect(vise().worldPose.position).toEqual(at)
    expect(said()).toEqual(['Held by Test vise - move the vise instead'])
  })

  it('the Move handle moves nothing, says the same line, and a drop where it already is says nothing', async () => {
    const { box0, stock } = await seatedInVise()
    const before = project()
    const now = drawn('a')
    commitPartDrop('a', { position: { x: now.minX, y: now.minY, z: 0 }, rotation: { x: 0, y: 0, z: 0 } })
    expect(said()).toEqual([])
    expect(commitPartDrop('a', { position: { x: now.minX + 25, y: now.minY, z: 0 }, rotation: { x: 0, y: 0, z: 0 } })).toBe(false)
    expect(project()).toBe(before)
    expect(stock()).toEqual(box0)
    expect(said()).toEqual(['Held by Test vise - move the vise instead'])
  })

  it('moving the vise on purpose carries the stock and the part, as one undo step', async () => {
    const { moveGearCarryingStock } = await import('../../store/slices/workholding')
    const { at, box0, stock } = await seatedInVise()
    const part0 = drawn('a'), history = state().projectHistory.length
    moveGearCarryingStock('vise-1', () => state().updateWorkholdingInstance('vise-1', { worldPose: { position: { ...at, x: at.x + 30, y: at.y - 10 }, rotation: { x: 0, y: 0, z: 0 } } }))
    expect(vise().worldPose.position).toEqual({ x: at.x + 30, y: at.y - 10, z: at.z })
    expect(stock().min.x).toBeCloseTo(box0.min.x + 30, 6)
    expect(stock().min.y).toBeCloseTo(box0.min.y - 10, 6)
    expect(drawn('a').minX).toBeCloseTo(part0.minX + 30, 6)
    expect(drawn('a').minY).toBeCloseTo(part0.minY - 10, 6)
    expect(state().projectHistory.length).toBe(history + 1)
    state().undo()
    expect(vise().worldPose.position).toEqual(at)
    expect(stock()).toEqual(box0)
  })
  it('turning the vise turns the stock and the part with it, about the vise, as one undo step', async () => {
    const { turnGear } = await import('../../store/slices/workholding')
    const { at, box0, stock } = await seatedInVise()
    const row0 = project().geometry.find(g => g.id === 'a')!.position, history = state().projectHistory.length
    turnGear('vise-1', 90, active().id)
    expect(vise().worldPose.rotation.z).toBe(90)
    const row = project().geometry.find(g => g.id === 'a')!
    // turned 90 degrees about the vise origin: (dx, dy) -> (-dy, dx)
    expect(row.position.x).toBeCloseTo(at.x - (row0.y - at.y), 6)
    expect(row.position.y).toBeCloseTo(at.y + (row0.x - at.x), 6)
    expect(row.rotation.z).toBeCloseTo(90, 6)
    expect(planBedScene(project()).poses.find(p => p.id === 'a')!.rotation.z).toBeCloseTo(90, 6)
    const b = stock()
    expect(b.max.x - b.min.x).toBeCloseTo(box0.max.y - box0.min.y, 6)
    expect(b.max.y - b.min.y).toBeCloseTo(box0.max.x - box0.min.x, 6)
    expect(state().projectHistory.length).toBe(history + 1)
    state().undo()
    expect(stock()).toEqual(box0)
  })
})
