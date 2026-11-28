// @vitest-environment jsdom
// Owner 2026-11-08: a new bed is a completely different workspace.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { useCamStore, selectUnreadConsoleErrorCount, persistPartialize } from '../../store'
import { addBed, addFixedStockRow, moveSetupToBed, removeBed } from '../../store/slices/setup'
import { focusBed } from '../../ui2/beds/bedMachineSync'
import { fitCheck } from '../../ui2/model/partDestination'
import { useStatusTransitions } from '../../ui2/home/statusLine'
import { getGenerationRun, resetGenerationRun, generationRunning } from '../../ui2/toolpath/generationRun'
import { UnreachableFacesSection } from '../../ui2/setup/UnreachableFaces'
import { usePostSession } from '../support/newUiSurfaces'
import type { ImportedGeometry, Operation, Setup } from '../../types'

const state = () => useCamStore.getState()
beforeEach(() => state().newProject())
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('keeps the real stock-fit warning off the new bed and restores it on return', () => {
  const stockId = addFixedStockRow(n => `Stock ${n}`)
  state().updateFixedStock(stockId, { width: 80, height: 18, depth: 16 }, { rideFixture: false })
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [{
    id: 'part-row', name: 'Project Model', partItemId: 'part', stockId,
    type: 'curves_2d', format: 'sketch', loaded: true,
    loops: [{ id: 'outline', layerId: 'L', closed: true, type: 'contour', area: 4480,
      points: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 56 }, { x: 0, y: 56 }] }],
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 56, z: 16 },
      size: { x: 80, y: 56, z: 16 }, center: { x: 40, y: 28, z: 8 } },
  } as ImportedGeometry] } }))
  expect(fitCheck('part')).toBe(false)
  const warnings = state().consoleEvents
  expect(warnings.at(-1)?.message).toContain("doesn't fit Stock 1")
  const bed2 = addBed()
  expect(focusBed(bed2)).toBe(true)
  expect(state().consoleEvents).toEqual([])
  expect(focusBed('bed-1')).toBe(true)
  expect(state().consoleEvents).toEqual(warnings)
})

it('isolates every console source, unread counts, clear, and import errors', () => {
  for (const source of ['workbench', 'toolpath', 'batch', 'simulation', 'sketch', 'app', 'import']) {
    state().addConsoleEvent({ severity: 'error', source, message: `${source} bed 1 notice` })
  }
  state().setBrepImportError('Bed 1 import failed')
  const first = state().consoleEvents
  const bed2 = addBed()
  focusBed(bed2)
  expect(state().consoleEvents).toEqual([])
  expect(state().brepImportError).toBeNull()
  expect(selectUnreadConsoleErrorCount(state())).toBe(0)
  state().addConsoleEvent({ severity: 'error', source: 'simulation', message: 'Bed 2 simulation notice' })
  expect(state().consoleEvents[0].id).toBeGreaterThan(first.at(-1)!.id)
  state().markConsoleRead()
  focusBed('bed-1')
  expect(state().consoleEvents).toEqual(first)
  expect(state().brepImportError).toBe('Bed 1 import failed')
  expect(selectUnreadConsoleErrorCount(state())).toBe(first.length)
  state().clearConsoleEvents()
  focusBed(bed2)
  expect(state().consoleEvents.map(e => e.message)).toEqual(['Bed 2 simulation notice'])
  expect(selectUnreadConsoleErrorCount(state())).toBe(0)
  expect(persistPartialize(state())).not.toHaveProperty('bedDiagnostics')
})

it('does not call a bed switch a generation completion or failure', () => {
  const setup = { id: 'setup', operations: [{ id: 'op', enabled: true, status: 'computing' } as Operation] } as Setup
  useCamStore.setState(s => ({ project: { ...s.project, setups: [setup], activeSetupId: setup.id } }))
  const bed2 = addBed()
  renderHook(useStatusTransitions)
  act(() => { focusBed(bed2) })
  expect(state().consoleEvents).toEqual([])
  act(() => { focusBed('bed-1') })
  expect(state().consoleEvents).toEqual([])
  act(() => useCamStore.setState(s => ({ project: { ...s.project, setups: [{ ...setup,
    operations: [{ ...setup.operations[0], status: 'ready' }],
  }] } })))
  expect(state().consoleEvents.at(-1)?.severity).toBe('success')
})

it('uses the active setup bed for a legacy project before its first workspace switch', () => {
  const setup = { id: 'legacy-setup', operations: [{ id: 'legacy-op', enabled: true, status: 'computing' } as Operation] } as Setup
  useCamStore.setState(s => ({ project: { ...s.project, setups: [setup], activeSetupId: setup.id } }))
  const bed2 = addBed()
  expect(moveSetupToBed(setup.id, bed2)).toBe(true)
  expect(state().project.activeBedId).toBeUndefined()
  renderHook(useStatusTransitions)
  act(() => { focusBed('bed-1') })
  expect(state().consoleEvents).toEqual([])
})

it('routes a deferred operation notice to its inactive bed', () => {
  useCamStore.setState(s => ({ project: { ...s.project,
    setups: [{ id: 'setup', operations: [{ id: 'op' } as Operation] } as Setup], activeSetupId: 'setup',
  } }))
  const bed2 = addBed()
  focusBed(bed2)
  state().addConsoleEvent({ severity: 'warning', source: 'toolpath', message: 'Late generation notice', entityRef: { kind: 'op', id: 'op' } })
  expect(state().consoleEvents).toEqual([])
  focusBed('bed-1')
  expect(state().consoleEvents.map(e => e.message)).toEqual(['Late generation notice'])
})

it('clears the previous bed generation summary and ignores its background batch', () => {
  resetGenerationRun()
  getGenerationRun()
  const setup = { id: 'setup', operations: [{ id: 'op', enabled: true, status: 'computing' } as Operation] } as Setup
  useCamStore.setState(s => ({ project: { ...s.project, setups: [setup], activeSetupId: null } }))
  useCamStore.setState(s => ({ project: { ...s.project, setups: [{ ...setup,
    operations: [{ ...setup.operations[0], status: 'ready' }],
  }] } }))
  expect(getGenerationRun().summary?.generated).toBe(1)
  const bed2 = addBed()
  focusBed(bed2)
  expect(getGenerationRun().summary).toBeNull()
  useCamStore.setState({ toolpathBatch: { id: 'background', bedId: 'bed-1', total: 2, completed: 1 } })
  expect(generationRunning(state())).toBe(false)
  expect(getGenerationRun().startedAt).toBeNull()
})

it('does not retain an unreachable-face count when the next bed has no view result', () => {
  vi.stubGlobal('__cncViewport', { showUnreachableFaces: () => ({ faces: 3, byPart: { part: 3 } }) })
  const view = render(<UnreachableFacesSection partIds={['part']} />)
  expect(screen.getByTestId('setup-card-reach').textContent).toContain('3')
  const bed2 = addBed()
  vi.stubGlobal('__cncViewport', {})
  act(() => { focusBed(bed2) })
  view.rerender(<UnreachableFacesSection partIds={[]} />)
  expect(screen.queryByTestId('setup-card-reach')).toBeNull()
})

it('keeps a STEP read failure on the bed that started the import', async () => {
  let fail!: (reason: Error) => void
  const bytes = new Promise<ArrayBuffer>((_resolve, reject) => { fail = reject })
  const importing = state().importBrepGeometry({ name: 'bed1.step', arrayBuffer: () => bytes } as File)
  expect(state().brepImportStatus?.fileName).toBe('bed1.step')
  const bed2 = addBed()
  focusBed(bed2)
  expect(state().brepImportStatus).toBeNull()
  fail(new Error('read failed'))
  await importing
  expect(state().brepImportError).toBeNull()
  focusBed('bed-1')
  expect(state().brepImportStatus).toBeNull()
  expect(state().brepImportError).toContain('read failed')
})

it('keeps deferred Post notices and the inline import error on their original bed', async () => {
  useCamStore.setState({ activeModal: 'post-process' })
  const session = renderHook(() => usePostSession())
  expect(session.result.current).not.toBeNull()
  let fail!: (reason: Error) => void
  const bytes = new Promise<ArrayBuffer>((_resolve, reject) => { fail = reject })
  let importing!: Promise<void>
  act(() => { importing = session.result.current!.handleImportPost({ name: 'bed1.post', size: 0, arrayBuffer: () => bytes } as File) })
  const bed2 = addBed()
  act(() => { focusBed(bed2) })
  await act(async () => { fail(new Error('Bed 1 post import failed')); await importing })
  expect(state().consoleEvents.some(e => e.message.includes('Bed 1 post import failed'))).toBe(false)
  expect(session.result.current!.importError).toBeNull()
  expect(session.result.current!.postActionNotice?.message ?? '').not.toContain('Bed 1 post import failed')
  act(() => { focusBed('bed-1') })
  expect(state().consoleEvents.some(e => e.message.includes('Bed 1 post import failed'))).toBe(true)
})

it('does not resurrect notices from removed beds or a reopened project', async () => {
  const bed2 = addBed()
  focusBed(bed2)
  state().addConsoleEvent({ severity: 'warning', source: 'app', message: 'Old bed 2' })
  const removedEventId = state().consoleEvents.at(-1)!.id
  focusBed('bed-1')
  removeBed(bed2)
  const replacement = addBed()
  focusBed(replacement)
  expect(state().consoleEvents).toEqual([])
  state().addConsoleEvent({ severity: 'warning', source: 'app', message: 'Before reopen' })
  expect(state().consoleEvents.at(-1)!.id).toBeGreaterThan(removedEventId)
  state().clearConsoleEvents()
  state().addConsoleEvent({ severity: 'warning', source: 'app', message: 'Before reopen' })
  expect(state().consoleEvents.at(-1)!.id).toBeGreaterThan(removedEventId + 1)
  focusBed('bed-1')
  const json = JSON.stringify(state().project)
  await state().loadProjectFromFile(json)
  focusBed(replacement)
  expect(state().consoleEvents.some(e => e.message === 'Before reopen')).toBe(false)
})

it('switches diagnostic ownership when undo/redo restores a different active bed', () => {
  state().addConsoleEvent({ severity: 'warning', source: 'app', message: 'Bed 1 warning' })
  const bed2 = addBed()
  focusBed(bed2)
  state().addConsoleEvent({ severity: 'warning', source: 'app', message: 'Bed 2 warning' })
  state().undo()
  expect(state().project.beds).toBeUndefined()
  expect(state().consoleEvents.map(e => e.message)).toEqual(['Bed 1 warning'])
  state().redo()
  expect(state().project.activeBedId).toBe(bed2)
  expect(state().consoleEvents.some(e => e.message === 'Bed 1 warning')).toBe(false)
})
