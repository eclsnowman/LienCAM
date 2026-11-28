// @vitest-environment jsdom
//
// Beds and Project tree: each bed keeps its own machine. Changing one bed's machine never changes
// another's, and the project's machine (what Post, Simulate and Send to Control read) is always
// the machine of the active setup's bed.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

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

const { useCamStore } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { createDefaultRegistry } = await import('../../ui2/registry/default')
const { bedsOf, machineOfBed } = await import('../../lib/project/beds')
const { syncBedMachines } = await import('../../lib/project/bedMachines')
const { addBed, moveSetupToBed, setBedMachine } = await import('../../store/slices/setup')
const { newBedOn } = await import('../../ui2/beds/newBed')
const { focusBed } = await import('../../ui2/beds/bedMachineSync')
const { importTargetSetup } = await import('../../ui2/setup/setupWorkflow')
const { planBedScene } = await import('../../ui2/view/bedScene')
const { controlMachine, buildProjectFileSnapshot, persistPartialize } = await import('../../store')
const { duplicateBed, removeBed } = await import('../../store/slices/setup')

import type { MachineConfig, Setup } from '../../types'
import type { MenuTarget } from '../../ui2/registry/types'

const state = () => useCamStore.getState()
const registry = createDefaultRegistry()

function plainSetup(id: string, x: number): Setup {
  return {
    id, name: id,
    wcs: {
      id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, fixtureOffsetOwner: 'setup',
      origin: { x, y: 0, z: 18 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    stock: {
      type: 'rectangular', width: 100, height: 60, depth: 18,
      offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'plywood',
    },
    operations: [], notes: '',
  } as unknown as Setup
}

const machineNames = () => bedsOf(state().project).map(b => machineOfBed(state().project, b).name)
let router: MachineConfig
let mill: MachineConfig

beforeEach(() => {
  mem.clear()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  state().newProject()
  state().addSetup(plainSetup('setup-a', 0))
  state().addSetup(plainSetup('setup-b', 300))
  router = state().project.machine
  mill = { ...router, id: 'test-mill', name: 'Test mill' }
})

afterEach(() => {
  resetDocumentHolder()
})

describe('each bed keeps its own machine', () => {
  // Owner, 2026-11-08 1:51 PM CT: "It should be like a completely different
  // workspace layout within the same project." Empty beds are active workspaces,
  // replacing the old setup-only activation and shared scene behavior.
  it('New bed activates an empty workspace on its own machine and keeps Bed 1 unchanged', async () => {
    state().setActiveSetup('setup-b')
    const original = state().project
    const bed2 = await newBedOn(mill)
    expect(state().project.activeBedId).toBe(bed2)
    expect(state().project.setups).toEqual([])
    expect(state().project.geometry).toEqual([])
    expect(state().project.machine.id).toBe(mill.id)
    expect(controlMachine(state()).id).toBe(mill.id)
    expect(importTargetSetup(state().project)).toBeNull()
    expect(planBedScene(state().project)).toMatchObject({ bedId: bed2, travel: mill.travel, stockIds: [] })
    expect(focusBed('bed-1')).toBe(true)
    expect(state().project.setups).toEqual(original.setups)
    expect(state().project.activeSetupId).toBe('setup-b')
    expect(state().project.machine.id).toBe(router.id)
  })

  it('a setup created on an empty bed stays there through switching and persistence', async () => {
    const bed2 = await newBedOn(mill)
    state().addSetup(plainSetup('bed2-setup', 50))
    state().setActiveSetup('bed2-setup')
    focusBed('bed-1')
    expect(state().project.setups.map(s => s.id)).toEqual(['setup-a', 'setup-b'])
    expect(bedsOf(state().project).find(b => b.id === bed2)?.setupIds).toEqual(['bed2-setup'])
    const s = state()
    const file = buildProjectFileSnapshot(s.project, s.toolLibrary, s.toolLibraries, s.holders)
    expect(file.beds?.find(b => b.id === bed2)?.workspace?.setups[0].id).toBe('bed2-setup')
    const recovery = persistPartialize(s).project
    expect(recovery.beds?.find(b => b.id === bed2)?.workspace?.setups[0].id).toBe('bed2-setup')
    state().setActiveSetup('bed2-setup')
    expect(state().project.activeBedId).toBe(bed2)
    expect(state().project.machine.id).toBe(mill.id)
    expect(state().project.setups.map(s => s.id)).toEqual(['bed2-setup'])
  })

  it('duplicates an independent bed and deletes it without merging its setups into Bed 1', async () => {
    const bed2 = await newBedOn(mill)
    state().addSetup(plainSetup('bed2-setup', 50))
    const duplicate = (await duplicateBed(bed2))!
    focusBed(duplicate)
    expect(state().project.setups).toHaveLength(1)
    expect(state().project.setups[0].id).not.toBe('bed2-setup')
    state().updateSetup(state().project.setups[0].id, { name: 'Copy edited' })
    focusBed(bed2)
    expect(state().project.setups[0].name).toBe('bed2-setup')
    expect(removeBed(bed2)).toBe(true)
    expect(state().project.activeBedId).toBe('bed-1')
    expect(state().project.setups.map(s => s.id)).toEqual(['setup-a', 'setup-b'])
    expect(bedsOf(state().project).some(b => b.id === bed2)).toBe(false)
  })

  it('moves a setup across workspace documents instead of leaving it in the old scene', async () => {
    const bed2 = await newBedOn(mill)
    focusBed('bed-1')
    expect(moveSetupToBed('setup-b', bed2)).toBe(true)
    expect(state().project.setups.map(s => s.id)).toEqual(['setup-a'])
    focusBed(bed2)
    expect(state().project.setups.map(s => s.id)).toEqual(['setup-b'])
    focusBed('bed-1')
    expect(state().project.setups.map(s => s.id)).toEqual(['setup-a'])
  })

  it('a project with no saved beds needs nothing', () => {
    expect(syncBedMachines(state().project, state().project)).toBeNull()
  })

  it('a second bed on the same machine is its own copy: editing one bed leaves the other alone', () => {
    state().setActiveSetup('setup-a')
    const bed2 = addBed({ machine: { ...router } })
    moveSetupToBed('setup-b', bed2)
    expect(bedsOf(state().project).every(b => b.machine !== undefined)).toBe(true)
    // the Machine window edits the project's machine: the active setup's bed only
    state().setProjectMachine({ ...state().project.machine, name: 'Router, edited' })
    expect(machineNames()).toEqual(['Router, edited', router.name])
    state().setActiveSetup('setup-b')
    expect(state().project.machine.name).toBe(router.name)
    state().setProjectMachine({ ...state().project.machine, name: 'Bed 2 edited' })
    expect(machineNames()).toEqual(['Router, edited', 'Bed 2 edited'])
  })

  it('the project machine (Post, Control) follows the active setup to its bed', () => {
    state().setActiveSetup('setup-a')
    const bed2 = addBed({ machine: mill })
    moveSetupToBed('setup-b', bed2)
    expect(state().project.machine.id).toBe(router.id)
    state().setActiveSetup('setup-b')
    expect(state().project.machine.id).toBe(mill.id)
    state().setActiveSetup('setup-a')
    expect(state().project.machine.id).toBe(router.id)
    expect(machineNames()).toEqual([router.name, mill.name])
  })

  it("changing the active bed's machine in its card changes the project machine, and only that bed", () => {
    state().setActiveSetup('setup-b')
    const bed2 = addBed({ machine: { ...router } })
    moveSetupToBed('setup-b', bed2)
    setBedMachine(bed2, { ...mill })
    expect(state().project.machine.id).toBe(mill.id)
    expect(machineNames()).toEqual([router.name, mill.name])
  })

  it('New bed on the project machine stores its own copy', async () => {
    const bedId = await newBedOn(router)
    expect(bedsOf(state().project).find(b => b.id === bedId)?.machine?.id).toBe(router.id)
  })

  it("a bed's right-click Machine… makes that bed active first, so the window edits that bed", () => {
    state().setActiveSetup('setup-a')
    const bed2 = addBed({ machine: mill })
    moveSetupToBed('setup-b', bed2)
    const target: MenuTarget = { kind: 'bed', bedId: bed2 }
    const entry = registry.objectMenu(target, 'setup').find(c => c.id === 'bed.machine')
    expect(entry?.present?.({ workspace: 'setup', target }) ?? true).toBe(true)
    void entry!.run({ workspace: 'setup', target })
    expect(state().project.activeSetupId).toBe('setup-b')
    expect(state().project.machine.id).toBe(mill.id)
  })
})
