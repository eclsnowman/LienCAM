// @vitest-environment jsdom
//
// Main Home's shared libraries (9-main-home.png rail and note 3), opened from Main Home's rail:
// - Block library: the selected sketch block is kept with its picture and inserts into any open
//   sketch as an instance of the same definition.
// - Project templates: a job's machine, beds and each setup's stock and origin (no parts, no ops)
//   start a new job.
// - Recover autosaves: the jobs whose model has autosaved changes their file never got. Opening the
//   window restores nothing; Restore opens the job, where the open asks.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createElement as h } from 'react'
import { strToU8 } from 'fflate'
import { useCamStore } from '../../store'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { documentIdForProject, setDocumentStorage } from '../../doc/documentHolder'
import { autosaveDataKey, autosaveStateKey } from '../../doc/persist/autosave'
import { InMemoryDocumentStorage } from '../../doc/persist/storage'
import type { Sketch, SketchBlockEntity } from '../../lib/sketch/types'
import type { Setup } from '../../types'
import { StartWindow } from '../../ui2/home/StartWindow'
import { noteJob, resetJobLedgerForTest } from '../../ui2/home/jobLedger'

// This round's modules load at run time, so a tree without them fails at an assertion (the proof's
// old run), not at an import.
async function optional<T>(load: Promise<T>): Promise<Partial<T>> { try { return await load } catch { return {} } }
const loadAt = (path: string): Promise<unknown> => import(/* @vite-ignore */ path)
const windows = await optional(loadAt('/src/ui2/home/LibraryWindows.tsx') as Promise<typeof import('../../ui2/home/LibraryWindows')>)
const stores = await optional(loadAt('/src/ui2/home/libraryStores.ts') as Promise<typeof import('../../ui2/home/libraryStores')>)
function need<T>(value: T | undefined): T {
  expect(value, 'Main Home libraries are built').toBeDefined()
  return value as T
}
const state = () => useCamStore.getState()

function mount() {
  const Libraries = need(windows.LibraryWindows)
  return render(h('div', null, h(StartWindow), h(Libraries)))
}
function openMainHome() { act(() => useProjectPicker.getState().show('recent')) }
function rail(id: string) {
  const item = screen.queryByTestId(`ui2-main-rail-${id}`)
  expect(item, `Main Home rail has ${id}`).not.toBeNull()
  fireEvent.click(item!)
}

/** A sketch holding one block: a 20 x 10 slot outline (two lines and two arcs). */
function sketchWithBlock(): { sketch: Sketch; block: SketchBlockEntity } {
  const block = {
    id: 'blk', kind: 'block', construction: false, origin: { x: 40, y: 5 }, rotation: 0, scale: 1, name: 'Slot 20',
    members: {
      entities: [
        { id: 'l1', kind: 'line', construction: false, start: { x: -5, y: -5 }, end: { x: 5, y: -5 } },
        { id: 'l2', kind: 'line', construction: false, start: { x: 5, y: 5 }, end: { x: -5, y: 5 } },
        { id: 'a1', kind: 'arc', construction: false, center: { x: 5, y: 0 }, radius: 5, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 },
        { id: 'a2', kind: 'arc', construction: false, center: { x: -5, y: 0 }, radius: 5, startAngle: Math.PI / 2, endAngle: Math.PI * 1.5 },
      ],
      constraints: [], dimensions: [],
    },
  } as unknown as SketchBlockEntity
  return { block, sketch: { entities: [block], constraints: [], dimensions: [] } as unknown as Sketch }
}

beforeEach(() => {
  localStorage.clear()
  stores.blockLibrary?.resetForTest()
  stores.projectTemplates?.resetForTest()
  resetJobLedgerForTest()
  act(() => { state().newProject() })
  act(() => { useCamStore.setState({ requestConfirmChoice: async () => 'alt' } as never) })
})
afterEach(() => {
  cleanup()
  act(() => { useProjectPicker.getState().close(); stores.useLibraryWindow?.getState().hide() })
  setDocumentStorage(null)
})

describe('Main Home: Block library', () => {
  it('keeps the selected sketch block with its picture and inserts it into the open sketch', () => {
    const { sketch } = sketchWithBlock()
    // the solver runs in a worker the test environment does not have
    act(() => { useCamStore.setState({ activeSketch: sketch, sketchSelectedIds: ['blk'], solveSketch: () => {} } as never) })
    mount()
    openMainHome()
    rail('blocks')
    expect(screen.queryByTestId('ui2-start-window'), 'Main Home closes; the library opens').toBeNull()
    const win = screen.getByTestId('ui2-lib-window')
    expect(within(win).getByTestId('ui2-lib-body').getAttribute('data-lib')).toBe('blocks')

    fireEvent.click(within(win).getByTestId('ui2-lib-save-block'))
    const kept = need(stores.blockLibrary).read()
    expect(kept.map(b => b.name)).toEqual(['Slot 20'])
    expect(kept[0].members.entities).toHaveLength(4)
    const card = within(win).getByTestId('ui2-lib-block')
    expect(card.querySelectorAll('svg polyline').length, 'each block has a picture').toBe(4)
    expect(JSON.parse(localStorage.getItem('liencam.ui2.blockLibrary') ?? '[]')).toHaveLength(1)

    // a new sketch: the block goes in as an instance of one shared definition
    act(() => { useCamStore.setState({ activeSketch: { entities: [], constraints: [], dimensions: [] } as unknown as Sketch, sketchSelectedIds: [] }) })
    fireEvent.click(within(win).getByTestId(`ui2-lib-insert-${kept[0].id}`))
    const after = state().activeSketch!
    const placed = after.entities.filter((e): e is SketchBlockEntity => e.kind === 'block')
    expect(placed).toHaveLength(1)
    expect(placed[0].defId).toBe(kept[0].id)
    expect(after.blockDefs?.[kept[0].id]?.members.entities).toHaveLength(4)
    expect(state().sketchSelectedIds).toEqual([placed[0].id])
  })

  it('says what Save and Insert need while they cannot run', () => {
    act(() => { stores.useLibraryWindow?.getState().show('blocks') })
    act(() => { need(stores.blockLibrary).add({ id: 'b1', name: 'Logo', savedAt: new Date().toISOString(), members: { entities: [], constraints: [], dimensions: [] } }) })
    mount()
    expect(screen.getByTestId('ui2-lib-save-block').getAttribute('data-unavailable')).toBe('true')
    expect(screen.getByTestId('ui2-lib-insert-b1').getAttribute('data-unavailable')).toBe('true')
  })
})

describe('Main Home: Project templates', () => {
  it('saves the machine, beds and setup stock and starts a new job from them', async () => {
    act(() => {
      useCamStore.setState(st => ({ project: { ...st.project, setups: [{
        id: 'sA', name: 'Op 1 top', notes: 'x', operations: [{ id: 'o1' }],
        stock: { type: 'rectangular', width: 120, height: 30, depth: 80, offsetX: 1, offsetY: 1, offsetZTop: 0.5, offsetZBottom: 0, material: 'Aluminum 6061' },
        wcs: { id: 'w', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 30 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, snapGeoId: 'g1' },
      } as unknown as Setup] } }))
    })
    const machine = state().project.machine.name
    const stock = state().project.setups[0].stock
    mount()
    openMainHome()
    rail('templates')
    const win = screen.getByTestId('ui2-lib-window')
    fireEvent.change(within(win).getByTestId('ui2-lib-template-name').querySelector('input') ?? within(win).getByTestId('ui2-lib-template-name'), { target: { value: 'Vise job' } })
    fireEvent.click(within(win).getByTestId('ui2-lib-save-template'))
    const [kept] = need(stores.projectTemplates).read()
    expect(kept.name).toBe('Vise job')
    expect(kept.setups.map(s => [s.name, s.operations.length])).toEqual([['Op 1 top', 0]])
    expect(within(win).getByTestId(`ui2-lib-template-${kept.id}`).textContent).toContain(machine)

    const oldId = state().project.id
    await act(async () => { fireEvent.click(within(win).getByTestId(`ui2-lib-start-${kept.id}`)); await new Promise(r => setTimeout(r, 0)) })
    const p = state().project
    expect(p.id, 'a new job').not.toBe(oldId)
    expect(p.machine.name).toBe(machine)
    expect(p.setups.map(s => s.name)).toEqual(['Op 1 top'])
    expect(p.setups[0].id).not.toBe('sA')
    expect(p.setups[0].operations).toEqual([])
    expect(p.setups[0].stock).toEqual(stock)
    expect(p.setups[0].wcs.origin.z).toBe(30)
    expect(p.setups[0].wcs.snapGeoId, 'nothing ties the origin to the old job\'s parts').toBeUndefined()
    expect(screen.queryByTestId('ui2-lib-window'), 'the window closes on the new job').toBeNull()
  })
})

describe('Main Home: Recover autosaves', () => {
  it('lists jobs with unsaved model changes and restores nothing until Restore is clicked', async () => {
    const storage = new InMemoryDocumentStorage()
    setDocumentStorage(storage)
    const docId = documentIdForProject('p-old')
    await storage.write(autosaveDataKey(docId), new Uint8Array([1, 2, 3]))
    await storage.write(autosaveStateKey(docId), strToU8(JSON.stringify({ unclean: true, revision: 7 })))
    const clean = documentIdForProject('p-clean')
    await storage.write(autosaveDataKey(clean), new Uint8Array([1]))
    await storage.write(autosaveStateKey(clean), strToU8(JSON.stringify({ unclean: false, revision: 2 })))
    const row = { beds: 1, setups: 1, machines: ['Mill'], needsRecalc: 0, ready: 1, ops: 2, seenAt: new Date().toISOString() }
    noteJob({ ...row, name: 'Saved job', id: 'p-clean' })
    noteJob({ ...row, name: 'Bracket', id: 'p-old' })
    const before = state().project

    mount()
    openMainHome()
    await act(async () => { rail('recover'); await new Promise(r => setTimeout(r, 0)) })
    const list = screen.getByTestId('ui2-lib-recover')
    expect(within(list).queryByTestId('ui2-lib-recover-p-old')?.textContent).toContain('Bracket')
    expect(within(list).queryByTestId('ui2-lib-recover-p-clean'), 'a clean job has nothing to recover').toBeNull()
    expect(within(list).getByTestId('ui2-lib-restore-p-old')).toBeTruthy()
    expect(state().project, 'opening the list restores nothing').toBe(before)
    const kept = await storage.read(autosaveStateKey(docId))
    expect(JSON.parse(new TextDecoder().decode(kept)).unclean, 'the autosave is left as it was').toBe(true)
  })
})
