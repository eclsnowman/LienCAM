// @vitest-environment jsdom
//
// The owner 11-04 5:44 PM CT: "Keep the ribbon, remove the sheet bar". In the New UI the open drawing has
// no second toolbar (Linear .. Balloon, Export PDF/DXF, Undo/Redo above the sheet); the Drawing mode
// ribbon is the one place for those tools. The Model|Drawing switch, the breadcrumb and the Sheet size
// picker stay. The ribbon's commands (ui2/model-modes MODE_COMMANDS, through drawingEditorPort) still
// drive the editor: a tool, the sheet size, and drawing Undo/Redo. The classic window keeps its bar
// until old-UI slice 3. Real Model page and local kernel, as drawingEntry.wo2750.

import { stubCanvas2d } from './stubCanvas2d'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} as Storage })

const { SolidsWorkbenchPage } = await import('../../components/model3d')
const { createLocalGeomService } = await import('../../geom')
const { createFakeSceneRuntime } = await import('./fakeSceneRuntime')
const { resetDocumentHolder, getDrawingRecords, LEGACY_MODEL_ITEM_ID } = await import('../../doc/documentHolder')
const { resetDrawingSession } = await import('../../components/model3d/drawing/DrawingEntry')
const { resetDrawnViews } = await import('../../components/model3d/drawing/DrawingEditor')
const { drawingEditorPort } = await import('../../components/model3d/drawing/drawingModePort')
const { createFeatureCommand } = await import('../../components/model3d/dialogs/createFeatureCommand')
const { MODE_COMMANDS } = await import('../../ui2/model-modes/commands')

import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { mintRectangleSketch } from './mintRectangleSketch'

let restoreCanvas2d: (() => void) | null = null
beforeEach(() => {
  restoreCanvas2d = stubCanvas2d()
  resetDocumentHolder(); resetDrawingSession(); resetDrawnViews()
  vi.stubGlobal('alert', vi.fn())
})
afterEach(() => {
  cleanup()
  act(() => {  })

  restoreCanvas2d?.(); restoreCanvas2d = null
  vi.unstubAllGlobals()
  resetDocumentHolder(); resetDrawingSession(); resetDrawnViews()
})

const hooks = () => window.__solidsWorkbenchHooks!
const command = (id: string) => {
  const c = MODE_COMMANDS.find(m => m.id === id)
  if (c === undefined) throw new Error(`no ribbon command ${id}`)
  return c
}
const run = (id: string) => act(() => { void command(id).run({ workspace: 'model' } as never) })
const sheetSize = () => (screen.getByTestId('drawing-sheet-size') as HTMLSelectElement).value
const ribbonToolIds = ['linear', 'angle', 'radius', 'diameter', 'balloon', 'detail', 'sizeLetter', 'sizeA4', 'exportPdf', 'exportDxf', 'exportDxfLogo', 'undo', 'redo']

describe('Drawing sheet bar in the New UI', () => {
  it('has no second toolbar; the switch, breadcrumb and sheet size stay; the ribbon commands still drive the drawing', async () => {
    act(() => {  })
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={createFakeSceneRuntime} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 30_000 })
    const sketchId = await mintRectangleSketch({ width: '40', height: '20', offset: '10' })
    hooks().history.execute(createFeatureCommand(hooks().dag, {
      id: 'F1', kind: 'feature', consumes: [sketchId],
      payload: { opType: 'extrude', sketchId, distance: 20, direction: 'up', boolMode: 'newBody', name: 'Part F1' },
    }))
    await hooks().fullResync(['F1'])
    await waitFor(() => expect(screen.getByTestId('body-row-F1')).toBeTruthy(), { timeout: 30_000 })
    if (screen.queryByTestId('drawing-create') === null) fireEvent.click(screen.getByTestId('workbench-section-drawings-header'))
    fireEvent.click(screen.getByTestId('drawing-create'))
    await waitFor(() => expect(screen.getByTestId('drawing-status').getAttribute('data-state')).toBe('current'), { timeout: 30_000 })

    // New UI: no toolbar on the sheet, none of its buttons
    expect(screen.queryByRole('toolbar')).toBeNull()
    for (const id of ['drawing-tool-linear', 'drawing-tool-balloon', 'drawing-export-pdf', 'drawing-export-dxf', 'drawing-undo', 'drawing-redo']) {
      expect(screen.queryByTestId(id), id).toBeNull()
    }
    expect(screen.getByTestId('drawing-switch-model')).toBeTruthy()
    expect(screen.getByTestId('drawing-switch-drawing')).toBeTruthy()
    expect(screen.getByTestId('drawing-breadcrumb').textContent).toContain('Drawing of Part F1')
    expect(screen.getByTestId('drawing-sheet-size')).toBeTruthy()

    // every removed button has its ribbon twin, and they act on this drawing
    for (const id of ribbonToolIds) expect(MODE_COMMANDS.some(m => m.id === `model.drawing.${id}`), id).toBe(true)
    run('model.drawing.linear')
    expect(drawingEditorPort.get()?.tool).toBe('linear')
    run('model.drawing.linear')
    expect(drawingEditorPort.get()?.tool).toBeNull()
    expect(sheetSize()).toBe('letter')
    run('model.drawing.sizeA4')
    expect(sheetSize()).toBe('a4')
    expect(getDrawingRecords(LEGACY_MODEL_ITEM_ID).documents[0].sheets[0].sizeMm).toEqual([297, 210])
    run('model.drawing.undo')
    expect(sheetSize()).toBe('letter')
    run('model.drawing.redo')
    expect(sheetSize()).toBe('a4')
    expect(command('model.drawing.exportPdf').availability({ workspace: 'model' } as never).ready).toBe(true)
  }, 120_000)
})
