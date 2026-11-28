// Owner 2026-11-08: "Each bed gets its own collapsible area in the tree." Parts are nested, not a registered peer section.
// @vitest-environment jsdom
// W1 (workflow plan, decisions 1 and 2; the owner approved 10-31): parts first or setup first, and a
// setup is never empty. Driven through the production entry points: Setup's import, the Parts list
// rows, the right-click menus and the ribbon's New bed.
//   1 The first import makes Setup A around the part: auto stock, origin on the stock's top, on Bed 1.
//   2 A later import lands in the active setup and its auto stock grows to fit (one undo step).
//   3 Setup first: right-click a setup > Add part lists the parts it lacks (and a file import).
//   4 Ctrl-click picks parts; New setup from picked parts makes Setup B around them.
//   5 New bed asks for its machine (right-click submenu; the ribbon opens the machine list).
//   6 Bed 1 runs on the machine picked at first launch.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry, MachineConfig, Vec3 } from '../../types'
import type { MenuTarget, ObjectCommandSpec } from '../../ui2/registry/types'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { PartsSection } = await import('../../ui2/setup/sections')
const { createDefaultRegistry } = await import('../../ui2/registry/default')
await import('../../ui2/registry')
const { registration: bedsRegistration } = await import('../../ui2/beds/registration')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { importPartFile } = await import('../../ui2/setup/importFile')
const { bedsOf, machineOfBed, partLinksOf } = await import('../../lib/project/beds')
const { wcsBoundStockId } = await import('../../lib/post/workOffsets')
const { stockWorldBounds } = await import('../../store/stockAssignment')

const state = () => useCamStore.getState()
const registry = createDefaultRegistry()

/** The viewport's STL reader, standing in for the 3D view: each file reads as the box it names. */
const boxes = new Map<string, { min: Vec3; max: Vec3 }>()
Object.defineProperty(window, '__cncViewport', { configurable: true, value: {
  addSTL: async (_bytes: ArrayBuffer, _id: string, name: string) => boxes.get(name) ?? null,
} })

async function importStl(name: string, min: Vec3, max: Vec3): Promise<string> {
  boxes.set(name, { min, max })
  const before = new Set(state().project.geometry.map(g => g.id))
  // One zero-size triangle: the importer refuses a file with no triangles (P11-1).
  const stl = new Uint8Array(134); new DataView(stl.buffer).setUint32(80, 1, true)
  await importPartFile(new File([stl], `${name}.stl`))
  const added = state().project.geometry.find(g => !before.has(g.id))
  expect(added, `${name} imported`).toBeDefined()
  return added!.id
}

/** The entries a right-click menu on `target` offers (present ones only), as the host shows them. */
const offered = (target: MenuTarget): ObjectCommandSpec[] =>
  registry.objectMenu(target, 'setup').filter(c => c.present?.({ workspace: 'setup', target }) ?? true)
const entry = (target: MenuTarget, id: string): ObjectCommandSpec => {
  const c = offered(target).find(x => x.id === id)
  expect(c, `${id} offered`).toBeDefined()
  return c!
}

const setupNamed = (name: string) => state().project.setups.find(s => s.name === name)
const linkedParts = (name: string) => { const s = setupNamed(name); return s ? partLinksOf(state().project, s).map(l => l.partId) : [] }
const boundStock = (name: string) => {
  const s = setupNamed(name)
  const id = s ? wcsBoundStockId(s.wcs) : undefined
  return (state().project.stocks ?? []).find(st => st.id === id)
}

const machine = (id: string, name: string): MachineConfig => ({ ...state().project.machine, id, name, kit: [] })

beforeEach(() => {
  act(() => {
    mem.clear()
    boxes.clear()
    browserFrame.reset()
    state().newProject()
    state().setWorkspace('cam')
  })
})
afterEach(() => { cleanup() })

describe('W1: parts first or setup first', () => {
  it('the first import makes Setup A around the part, with the origin on the stock top', async () => {
    expect(state().project.setups).toHaveLength(0)
    const bracket = await importStl('bracket', { x: 0, y: 0, z: 0 }, { x: 40, y: 20, z: 10 })
    expect(state().project.setups.map(s => s.name)).toEqual(['Setup A'])
    const a = setupNamed('Setup A')!
    expect(state().project.activeSetupId).toBe(a.id)
    expect(linkedParts('Setup A')).toEqual([bracket])
    expect(bedsOf(state().project)[0].setupIds).toEqual([a.id])
    // its own auto stock wraps the part, and the work origin sits on the stock's top (front left)
    const stock = boundStock('Setup A')
    expect(stock?.mode).toBe('derived')
    expect(state().project.geometry.find(g => g.id === bracket)?.stockId).toBe(stock!.id)
    const box = stockWorldBounds(stock!)
    expect(box.max.x - box.min.x).toBeGreaterThanOrEqual(40)
    expect(a.wcs.origin).toEqual({ x: box.min.x, y: box.min.y, z: box.max.z })
    expect(a.wcs.originBinding).toMatchObject({ kind: 'stock_corner', stockId: stock!.id, cornerFace: 'top' })
  })

  it('a later import lands in the active setup and its auto stock grows to fit; one undo takes it out', async () => {
    const bracket = await importStl('bracket', { x: 0, y: 0, z: 0 }, { x: 40, y: 20, z: 10 })
    expect(boundStock('Setup A'), 'Setup A and its stock').toBeDefined()
    const widthBefore = (() => { const b = stockWorldBounds(boundStock('Setup A')!); return b.max.x - b.min.x })()
    const plate = await importStl('plate', { x: 100, y: 0, z: 0 }, { x: 160, y: 30, z: 6 })
    expect(state().project.setups).toHaveLength(1)
    expect(linkedParts('Setup A')).toEqual([bracket, plate])
    const grown = stockWorldBounds(boundStock('Setup A')!)
    expect(grown.max.x - grown.min.x).toBeGreaterThan(widthBefore + 100)
    act(() => { state().undo() })
    expect(linkedParts('Setup A')).toEqual([bracket])
    // Review A-32 (repin, rule 7): the import and its placing are one undo step, so the part goes too
    // (it stayed until a second Undo)
    expect(state().project.geometry.some(g => g.id === plate)).toBe(false)
  })

  it('setup first: right-click a setup > Add part lists the parts it lacks, and adds the one picked', async () => {
    await importStl('bracket', { x: 0, y: 0, z: 0 }, { x: 40, y: 20, z: 10 })
    const loose: ImportedGeometry = { ...state().project.geometry[0], id: 'loose', name: 'Loose', stockId: undefined, stockIdLocked: false }
    act(() => { state().addGeometry(loose) })
    expect(setupNamed('Setup A'), 'Setup A').toBeDefined()
    const a = setupNamed('Setup A')!
    const addPart = entry({ kind: 'setup', setupId: a.id }, 'setupRow.addPart')
    const subs = addPart.submenu!({ workspace: 'setup', target: { kind: 'setup', setupId: a.id } })
    expect(subs.map(s => s.label)).toEqual(['From file…', 'Loose'])
    act(() => { subs[1].run() })
    expect(linkedParts('Setup A')).toContain('loose')
  })

  it('Ctrl-click picks parts in the Parts list; New setup from picked parts makes Setup B around them', async () => {
    const bracket = await importStl('bracket', { x: 0, y: 0, z: 0 }, { x: 40, y: 20, z: 10 })
    const plate = await importStl('plate', { x: 100, y: 0, z: 0 }, { x: 160, y: 30, z: 6 })
    const lid = await importStl('lid', { x: 300, y: 0, z: 0 }, { x: 340, y: 40, z: 8 })
    const Parts = PartsSection
    render(<Parts />)
    fireEvent.click(screen.getByTestId(`browser-row-part:${plate}`))
    fireEvent.click(screen.getByTestId(`browser-row-part:${lid}`), { ctrlKey: true })
    const target = { kind: 'part', partId: lid, partKind: 'geometry' } as const
    expect(offered(target).map(c => c.id)).not.toContain('part.newSetupFromThis')
    await act(async () => { await entry(target, 'part.newSetupFromThese').run({ workspace: 'setup', target }) })
    expect(state().project.setups.map(s => s.name)).toEqual(['Setup A', 'Setup B'])
    expect(state().project.activeSetupId).toBe(setupNamed('Setup B')!.id)
    expect(linkedParts('Setup B')).toEqual([plate, lid])
    // they left Setup A's stock, so they left Setup A
    expect(linkedParts('Setup A')).toEqual([bracket])
    const b = boundStock('Setup B')!
    expect(b.id).not.toBe(boundStock('Setup A')!.id)
    expect(stockWorldBounds(b).min.x).toBeGreaterThanOrEqual(90)
    // a single part: New setup from this part
    expect(offered({ kind: 'part', partId: bracket, partKind: 'geometry' }).map(c => c.id)).toContain('part.newSetupFromThis')
  })

  it('New bed asks for its machine: a right-click submenu, and the ribbon opens the machine list', async () => {
    const mill = machine('mill-2', 'Mill 2')
    act(() => { useCamStore.setState({ machineLibrary: [state().project.machine, mill] }) })
    const project = { kind: 'project' } as const
    // Owner 2026-11-08: adding the bed immediately makes its machine active.
    const firstMachineName = state().project.machine.name
    const subs = entry(project, 'bed.add').submenu?.({ workspace: 'setup', target: project }) ?? []
    expect(subs.map(s => s.label)).toEqual([state().project.machine.name, 'Mill 2'])
    await act(async () => { subs[1].run(); await Promise.resolve() })
    const beds = bedsOf(state().project)
    expect(beds.map(b => machineOfBed(state().project, b).name)).toEqual([firstMachineName, 'Mill 2'])
    expect(state().project.machine.id).toBe(mill.id)
    expect(state().project.activeBedId).toBe(beds[1].id)
    // the ribbon's New bed asks first: no bed is made until a machine is picked
    const bedCount = bedsOf(state().project).length
    await act(async () => { await registry.commandRegistry.run('setup.newBed', { workspace: 'setup' }) })
    expect(bedsOf(state().project).length).toBe(bedCount)
    // the beds lane's window draws the machine list; picking one makes the bed on it
    const Menu = bedsRegistration.windows?.find(w => w.id === 'new-bed-menu')?.Component
    expect(Menu, 'the New bed machine menu').toBeDefined()
    render(<>{Menu && <Menu />}</>)
    await act(async () => { fireEvent.click(screen.getByTestId('new-bed-machine-mill-2')); await Promise.resolve() })
    expect(bedsOf(state().project).length).toBe(bedCount + 1)
  })

  it('Bed 1 runs on the machine picked at first launch', () => {
    const mill = machine('mill-2', 'Mill 2')
    act(() => { state().setProjectMachine(mill) })
    expect(machineOfBed(state().project, bedsOf(state().project)[0]).name).toBe('Mill 2')
  })
})
