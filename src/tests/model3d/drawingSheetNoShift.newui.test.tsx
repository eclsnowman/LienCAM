// @vitest-environment jsdom
//
// Beta QA 11-26: the pick prompt must not push the Drawing sheet down (it floated in flow, ~27 px), and the
// view / sheet are not selectable text (a double-click on the part card flooded them with a highlight), while
// real inputs keep selection. Same real Model page and local kernel as drawingSheetBar.newui.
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
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { resetDrawingSession } = await import('../../components/model3d/drawing/DrawingEntry')
const { resetDrawnViews } = await import('../../components/model3d/drawing/DrawingEditor')
const { createFeatureCommand } = await import('../../components/model3d/dialogs/createFeatureCommand')
const { MODE_COMMANDS } = await import('../../ui2/model-modes/commands')

import { readFileSync } from 'node:fs'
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

const drawingCss = readFileSync('src/components/model3d/drawing/drawing.css', 'utf8')
const viewCss = readFileSync('src/ui2/view/view.css', 'utf8')

describe('Drawing sheet: no shift under the pick prompt, no text selection', () => {
  it('the pick prompt floats in a zero-height slot, and the view and sheet block text selection but not inputs', async () => {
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

    expect(screen.queryByTestId('drawing-hint')).toBeNull()
    run('model.drawing.linear')
    const hint = screen.getByTestId('drawing-hint')
    // the prompt sits in the slot, not between the status line and the sheet in normal flow
    expect(hint.parentElement?.className).toBe('drawing-editor-hintslot')
    expect(hint.parentElement?.parentElement?.className).toBe('drawing-editor')
  }, 120_000)

  it('CSS: the slot has no height and the prompt is absolute; selection is off on view and sheet, on in inputs', () => {
    expect(drawingCss).toMatch(/\.drawing-editor-hintslot \{[^}]*height: 0;/)
    expect(drawingCss).toMatch(/\.drawing-editor-hintslot > \.drawing-editor-hint \{[^}]*position: absolute;/)
    expect(viewCss).toMatch(/\.ui2-view,\s*\[data-ui2\] \.drawing-editor \{ user-select: none;/)
    expect(viewCss).toMatch(/\.drawing-editor :is\(input, textarea[^}]*user-select: text;/)
  })
})
