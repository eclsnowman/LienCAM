// @vitest-environment jsdom
//
// While a drawing is open in the New UI, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z step the DRAWING's own
// Undo/Redo, the stack the ribbon's Undo and Redo step (drawingEditorPort), and the part is left
// alone. Before this the part editor's key owner took them for the part's history, so Ctrl+Z on a
// fresh dimension undid the part instead. When the drawing closes, the keys are the part's again.
// The real Model page and kernel with the New UI shell's one key listener (withStandardKeys); the
// part editor's capture-phase owner lets the chords pass only while a New UI drawing is open.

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

const { withStandardKeys } = await import('../../ui2/shell/standardKeys')
const { installShortcutListener } = await import('../../commands')
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { mintRectangleSketch } from './mintRectangleSketch'
import { modelToSheet } from '../../lib/drawing/annotations'
import type { ShortcutManager } from '../../commands/types'

let restoreCanvas2d: (() => void) | null = null
let uninstall: (() => void) | null = null
beforeEach(() => {
  restoreCanvas2d = stubCanvas2d()
  resetDocumentHolder(); resetDrawingSession(); resetDrawnViews()
  vi.stubGlobal('alert', vi.fn())
  // the New UI shell's one keydown listener, with nothing else bound
  const bare: ShortcutManager = { bind: () => () => {}, lookup: () => undefined, handle: () => false, bindings: () => new Map() }
  uninstall = installShortcutListener(document, withStandardKeys(bare))
})
afterEach(() => {
  uninstall?.(); uninstall = null
  cleanup()
  act(() => {  })

  restoreCanvas2d?.(); restoreCanvas2d = null
  vi.unstubAllGlobals()
  resetDocumentHolder(); resetDrawingSession(); resetDrawnViews()
})

const hooks = () => window.__solidsWorkbenchHooks!
const drawing = () => getDrawingRecords(LEGACY_MODEL_ITEM_ID).documents[0]
const dims = () => drawing().annotations.filter(a => a.kind === 'dimension')
const press = (key: string, shiftKey = false) => act(() => { fireEvent.keyDown(document.body, { key, ctrlKey: true, shiftKey }) })
function clickSheet(at: [number, number]): void {
  const svg = screen.getByTestId('drawing-sheet')
  const [w, h] = drawing().sheets[0].sizeMm
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  fireEvent.click(svg, { clientX: at[0], clientY: at[1] })
}

describe('Drawing undo keys in the New UI', () => {
  it('Ctrl+Z / Ctrl+Y step the open drawing, not the part; closed, Ctrl+Z undoes the part again', async () => {
    act(() => {  })
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={createFakeSceneRuntime} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 30_000 })
    const sketchId = await mintRectangleSketch({ width: '60', height: '40', offset: '0' })
    hooks().history.execute(createFeatureCommand(hooks().dag, {
      id: 'F1', kind: 'feature', consumes: [sketchId],
      payload: { opType: 'extrude', sketchId, distance: 20, direction: 'up', boolMode: 'newBody', name: 'Part F1' },
    }))
    await hooks().fullResync(['F1'])
    await waitFor(() => expect(screen.getByTestId('body-row-F1')).toBeTruthy(), { timeout: 30_000 })
    if (screen.queryByTestId('drawing-create') === null) fireEvent.click(screen.getByTestId('workbench-section-drawings-header'))
    fireEvent.click(screen.getByTestId('drawing-create'))
    await waitFor(() => expect(screen.getByTestId('drawing-status').getAttribute('data-state')).toBe('current'), { timeout: 30_000 })
    const part = hooks().dag.serialize()

    // a height dimension on the front view, through the ribbon's Linear (no sheet bar in the New UI)
    const linear = MODE_COMMANDS.find(c => c.id === 'model.drawing.linear')!
    act(() => { void linear.run({ workspace: 'model' } as never) })
    const front = drawing().sheets[0].views.find(v => v.id === 'view-front')!
    clickSheet(modelToSheet(front, [30, 0, 0]))
    clickSheet(modelToSheet(front, [30, 0, 20]))
    act(() => { void linear.run({ workspace: 'model' } as never) })
    expect(dims(), screen.queryByTestId('drawing-notice')?.textContent ?? 'no dimension').toHaveLength(1)

    press('z')
    expect(dims()).toHaveLength(0)
    expect(hooks().dag.serialize()).toBe(part)
    press('y')
    expect(dims()).toHaveLength(1)
    press('z')
    press('Z', true) // Ctrl+Shift+Z is redo too
    expect(dims()).toHaveLength(1)
    expect(hooks().dag.serialize()).toBe(part)
    // the ribbon's Undo steps the same stack
    act(() => { void MODE_COMMANDS.find(c => c.id === 'model.drawing.undo')!.run({ workspace: 'model' } as never) })
    expect(dims()).toHaveLength(0)
    expect(drawingEditorPort.get()?.canRedo).toBe(true)

    // the drawing closes: the keys are the part's again
    fireEvent.click(screen.getByTestId('drawing-switch-model'))
    expect(drawingEditorPort.get()).toBeNull()
    press('z')
    await waitFor(() => expect(hooks().dag.serialize()).not.toBe(part))
    expect(hooks().getBodyHandle('F1')).toBeUndefined()
  }, 120_000)
})
