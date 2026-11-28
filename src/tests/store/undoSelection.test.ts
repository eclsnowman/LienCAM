// Undo/redo audit (11-04): the selection after Undo and Redo names only things that exist.
// - Deleting the selected operation (or the setup that holds it) left the selection naming an
//   operation that was gone; Undo brings the operation back selected, Redo takes it away again.
// - Undo of a sketch line that was selected left the sketch selection naming the removed line.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Operation, Project, Setup } from '../../types'

class QuietWorker {
  onmessage: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(): void { /* no solve needed here */ }
  terminate(): void {}
}
vi.stubGlobal('Worker', QuietWorker)

let useCamStore: typeof import('../../store').useCamStore
let stepActiveHistory: typeof import('../../ui2/home/commands').stepActiveHistory

// P0-331: cold store + command imports exceed 30 s under CPU contention.
// Budget only this setup; keep the undo/redo assertion timeouts unchanged.
beforeAll(async () => {
  ;({ useCamStore } = await import('../../store'))
  ;({ stepActiveHistory } = await import('../../ui2/home/commands'))
}, 60_000)

const nextTurn = () => new Promise<void>((resolve) => { setTimeout(resolve, 0) })
const op = (id: string): Operation => ({ id, name: id, type: 'contour_2d', enabled: true, status: 'pending', toolId: 't', params: {} } as unknown as Operation)
const setup = (id: string, ops: Operation[]): Setup => ({ id, name: id, operations: ops } as unknown as Setup)

beforeEach(() => {
  useCamStore.setState((s) => ({
    workspace: 'cam',
    activeSketch: null,
    sketchSelectedIds: [],
    projectHistory: [], projectFuture: [], sketchHistory: [], sketchFuture: [], canUndo: false, canRedo: false,
    project: { ...s.project, setups: [setup('s1', [op('a'), op('b')]), setup('s2', [op('c')])], activeSetupId: 's1', activeOperationId: null } as Project,
  }))
})

const activeOp = () => useCamStore.getState().project.activeOperationId ?? null
const opIds = () => useCamStore.getState().project.setups.flatMap((st) => st.operations.map((o) => o.id))

describe('the selection after a delete, Undo and Redo names only what exists', () => {
  it('deleting the selected operation clears the selection; Undo brings it back selected; Redo clears it again', async () => {
    useCamStore.getState().setActiveOperation('b')
    await nextTurn()
    useCamStore.getState().removeOperation('s1', 'b')
    expect(opIds()).toEqual(['a', 'c'])
    expect(activeOp(), 'no selection of a deleted operation').toBeNull()
    stepActiveHistory('undo')
    expect(opIds()).toEqual(['a', 'b', 'c'])
    expect(activeOp()).toBe('b')
    stepActiveHistory('redo')
    expect(opIds()).toEqual(['a', 'c'])
    expect(activeOp()).toBeNull()
  })

  it('deleting another operation keeps the selection', async () => {
    useCamStore.getState().setActiveOperation('a')
    await nextTurn()
    useCamStore.getState().removeOperation('s1', 'b')
    expect(activeOp()).toBe('a')
  })

  it('deleting the setup that holds the selected operation clears the selection', async () => {
    useCamStore.getState().setActiveSetup('s2')
    useCamStore.getState().setActiveOperation('c')
    await nextTurn()
    useCamStore.getState().removeSetup('s2')
    expect(activeOp()).toBeNull()
    stepActiveHistory('undo')
    expect(activeOp()).toBe('c')
  })

  it('Undo of a selected sketch line leaves no selection of the removed line', async () => {
    useCamStore.getState().startNewSketch()
    await nextTurn()
    useCamStore.getState().addEntity({ id: 'l1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 30, y: 5 } })
    await nextTurn()
    useCamStore.getState().addEntity({ id: 'l2', kind: 'line', construction: false, start: { x: 0, y: 10 }, end: { x: 30, y: 20 } })
    useCamStore.getState().setSketchSelection(['l1', 'l2'])
    await nextTurn()
    stepActiveHistory('undo')
    expect(useCamStore.getState().activeSketch!.entities.some((e) => e.id === 'l2')).toBe(false)
    expect(useCamStore.getState().sketchSelectedIds, 'the line that is still there stays selected').toEqual(['l1'])
    stepActiveHistory('redo')
    expect(useCamStore.getState().activeSketch!.entities.some((e) => e.id === 'l2')).toBe(true)
    expect(useCamStore.getState().sketchSelectedIds).toEqual(['l1'])
  })
})
