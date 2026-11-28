// @vitest-environment jsdom
//
// LATER-26: hole and thread callouts through the REAL Model page, the real local kernel and the real store.
// The row's done-when: "a callout on a tapped hole updates after the hole size changes and reads stale when the hole
// is deleted; PDF and DXF exports show it; existing drawing tests unchanged".

import { stubCanvas2d } from './stubCanvas2d'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { SolidsWorkbenchPage } = await import('../../components/model3d')
const { createLocalGeomService } = await import('../../geom')
const { createFakeSceneRuntime } = await import('./fakeSceneRuntime')
const { resetDocumentHolder, getDrawingRecords, LEGACY_MODEL_ITEM_ID } = await import('../../doc/documentHolder')
const { resetDrawingSession } = await import('../../components/model3d/drawing/DrawingEntry')
const { resetDrawnViews } = await import('../../components/model3d/drawing/DrawingEditor')
const { createFeatureCommand } = await import('../../components/model3d/dialogs/createFeatureCommand')
const { EditFeaturePayloadCommand } = await import('../../components/model3d/dialogs/EditFeaturePayloadCommand')
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import type { SolidsWorkbenchHooks } from '../../components/model3d'
import { mintRectangleSketch } from './mintRectangleSketch'
import { modelToSheet } from '../../lib/drawing/annotations'
import type { DrawingDimension, DrawingDocument, DrawingView } from '../../lib/drawing/document'
import { drawingEditorPort } from '../../components/model3d/drawing/drawingModePort'
import { dxfTexts, pdfTexts } from '../drawing/exportTextReaders'

afterEach(cleanup)

let restoreCanvas2d: (() => void) | null = null
let savedBlobs: Blob[] = []
let savedCreateObjectURL: typeof URL.createObjectURL
let savedRevokeObjectURL: typeof URL.revokeObjectURL

beforeEach(() => {
  restoreCanvas2d = stubCanvas2d()
  resetDocumentHolder()
  resetDrawingSession()
  resetDrawnViews()
  savedBlobs = []
  vi.stubGlobal('alert', vi.fn())
  savedCreateObjectURL = URL.createObjectURL
  savedRevokeObjectURL = URL.revokeObjectURL
  URL.createObjectURL = ((blob: Blob) => { savedBlobs.push(blob); return 'blob:later26' }) as typeof URL.createObjectURL
  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL
})
afterEach(() => {
  restoreCanvas2d?.()
  restoreCanvas2d = null
  URL.createObjectURL = savedCreateObjectURL
  URL.revokeObjectURL = savedRevokeObjectURL
  vi.unstubAllGlobals()
  resetDocumentHolder()
  resetDrawingSession()
  resetDrawnViews()
})

function hooks(): SolidsWorkbenchHooks {
  const h = window.__solidsWorkbenchHooks
  if (h === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return h
}

function commitField(testId: string, raw: string): void {
  const input = screen.getByTestId(testId).querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: raw } })
  fireEvent.blur(input)
}

async function ready(): Promise<void> {
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 30_000 })
}

/** A 60 x 40 x 30 block with one blind tapped hole F2 (M6: 5 mm pilot, 14 deep, tapped 10) up from the bottom face at X 15. */
async function buildBlockWithTappedHole(depth: Record<string, unknown> = { kind: 'blind', distance: 14 }): Promise<Record<string, unknown>> {
  await ready()
  await mintRectangleSketch({ width: '60', height: '40', offset: '0' })
  await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
  fireEvent.click(screen.getByTestId('workbench-extrude'))
  commitField('extrude-distance', '30')
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(hooks().getBodyHandle('F1')).not.toBeUndefined(), { timeout: 30_000 })
  const payload = {
    opType: 'hole', ownerId: 'F1', faceId: 'F1:XTR:SK1:capStart', points: [{ x: 15, y: 20, z: 0 }],
    style: { kind: 'simple', diameter: 5 }, depth,
    seed: { x: 15, y: 20, z: 0 }, normal: { x: 0, y: 0, z: -1 }, placement: { kind: 'single' },
    thread: { designation: 'M6x1.0', tapDepth: 10, drillPointDeg: 118 }, name: 'Hole F2',
  }
  hooks().history.execute(createFeatureCommand(hooks().dag, { id: 'F2', kind: 'feature', consumes: ['F1'], payload }))
  await hooks().fullResync(['F2'])
  await waitFor(() => expect(hooks().getBodyHandle('F2')).not.toBeUndefined(), { timeout: 30_000 })
  return payload
}

async function createAndOpenDrawing(): Promise<string> {
  if (screen.queryByTestId('drawing-create') === null) fireEvent.click(screen.getByTestId('workbench-section-drawings-header'))
  await waitFor(() => expect((screen.getByTestId('drawing-create') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByTestId('drawing-create'))
  await waitFor(() => expect(screen.getByTestId('drawing-editor')).toBeTruthy())
  await viewsCurrent()
  return screen.getByTestId('drawing-editor').getAttribute('data-drawing-id') as string
}

async function viewsCurrent(): Promise<void> {
  await waitFor(() => expect(screen.getByTestId('drawing-status').getAttribute('data-state')).toBe('current'), { timeout: 30_000 })
}

function drawing(id: string): DrawingDocument {
  const d = getDrawingRecords(LEGACY_MODEL_ITEM_ID).documents.find((x) => x.id === id)
  if (d === undefined) throw new Error(`no drawing ${id}`)
  return d
}

function view(id: string, viewId: string): DrawingView {
  const v = drawing(id).sheets[0].views.find((x) => x.id === viewId)
  if (v === undefined) throw new Error(`no view ${viewId}`)
  return v
}

function clickSheet(id: string, at: [number, number]): void {
  const svg = screen.getByTestId('drawing-sheet')
  const [w, h] = drawing(id).sheets[0].sizeMm
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  fireEvent.click(svg, { clientX: at[0], clientY: at[1] })
}

function dims(id: string): DrawingDimension[] {
  return drawing(id).annotations.filter((a): a is DrawingDimension => a.kind === 'dimension')
}

const dimEl = (dimId: string): HTMLElement => screen.getByTestId(`drawing-dim-${dimId}`)
const dimState = (dimId: string, state: string) => waitFor(() => expect(dimEl(dimId).getAttribute('data-state')).toBe(state), { timeout: 30_000 })

describe('LATER-26 hole callouts through the Model page', () => {
  it('a callout on a tapped hole updates after the hole size changes, reads stale when the hole is deleted, and both files show it', async () => {
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={createFakeSceneRuntime} />)
    const payload = await buildBlockWithTappedHole()
    const id = await createAndOpenDrawing()

    // Pick the hole's wall, seen end-on in the top view, with the Hole callout tool.
    act(() => { drawingEditorPort.get()!.chooseTool('callout') })
    clickSheet(id, modelToSheet(view(id, 'view-top'), [15 + 2.5, 20, 50]))
    act(() => { drawingEditorPort.get()!.chooseTool('callout') })
    const made = dims(id).find((d) => d.hole !== undefined)
    expect(made, screen.queryByTestId('drawing-notice')?.textContent ?? 'no callout made').toBeDefined()
    const callout = made!.id
    await dimState(callout, 'current')
    expect(made!.hole?.featureId).toBe('F2')
    // Picking the same hole again selects its callout; it does not stack a second one on top.
    act(() => { drawingEditorPort.get()!.chooseTool('callout') })
    clickSheet(id, modelToSheet(view(id, 'view-top'), [15 + 2.5, 20, 50]))
    expect(screen.queryByTestId('drawing-notice')?.textContent ?? '').toMatch(/already has a callout/i)
    act(() => { drawingEditorPort.get()!.chooseTool('callout') })
    expect(dims(id).filter((d) => d.hole !== undefined)).toHaveLength(1)
    expect(dimEl(callout).getAttribute('data-text')).toBe('M6x1.0 X 10.00 DEEP / ⌀5.00 DRILL X 14.00 DEEP')

    // The hole is resized to M8: a 6.8 pilot, 16 deep, tapped 12. The same callout follows it.
    hooks().history.execute(new EditFeaturePayloadCommand('F2', {
      ...payload, style: { kind: 'simple', diameter: 6.8 }, depth: { kind: 'blind', distance: 16 },
      thread: { designation: 'M8x1.25', tapDepth: 12, drillPointDeg: 118 },
    }, ['F1']))
    await hooks().fullResync(['F2'])
    await viewsCurrent()
    await waitFor(() => expect(dimEl(callout).getAttribute('data-text')).toBe('M8x1.25 X 12.00 DEEP / ⌀6.80 DRILL X 16.00 DEEP'), { timeout: 30_000 })
    expect(dimEl(callout).getAttribute('data-state')).toBe('current')

    // Both files carry every line of the callout.
    const want = ['M8x1.25 X 12.00 DEEP', '⌀6.80 DRILL X 16.00 DEEP']
    await act(async () => { await drawingEditorPort.get()!.exportSheet('pdf') })
    await act(async () => { await drawingEditorPort.get()!.exportSheet('dxf') })
    const pdf = new Uint8Array(await savedBlobs.find((b) => b.type === 'application/pdf')!.arrayBuffer())
    const dxf = await savedBlobs.find((b) => b.type === 'application/dxf')!.text()
    for (const line of want) {
      expect(pdfTexts(pdf), `PDF has ${line}`).toContain(line)
      expect(dxfTexts(dxf), `DXF has ${line}`).toContain(line)
    }

    // The hole is deleted: the callout reads stale and keeps its last text.
    fireEvent.contextMenu(screen.getByTestId('feature-row-F2'))
    fireEvent.click(screen.getByTestId('tree-context-menu-delete'))
    fireEvent.click(screen.getByTestId('tree-delete-confirm-confirm'))
    await waitFor(() => expect(screen.queryByTestId('feature-row-F2')).toBeNull())
    await viewsCurrent()
    await dimState(callout, 'missing')
    expect(dimEl(callout).getAttribute('data-value')).toBe('')
    expect(dimEl(callout).getAttribute('data-text')).toBe('M8x1.25 X 12.00 DEEP / ⌀6.80 DRILL X 16.00 DEEP')
    expect(dims(id).find((d) => d.id === callout)?.hole?.lastGoodText).toEqual(want)

    // And a stale callout is marked as such in the export.
    savedBlobs = []
    await act(async () => { await drawingEditorPort.get()!.exportSheet('dxf') })
    const staleDxf = dxfTexts(await savedBlobs.find((b) => b.type === 'application/dxf')!.text())
    expect(staleDxf).toContain(want[0])
    expect(staleDxf.some((t) => t.startsWith('LAST KNOWN'))).toBe(true)
  }, 300_000)

  it('a through-drilled pilot tapped only part way keeps its thread depth on the sheet, the PDF and the DXF', async () => {
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={createFakeSceneRuntime} />)
    await buildBlockWithTappedHole({ kind: 'throughAll' })
    const id = await createAndOpenDrawing()
    act(() => { drawingEditorPort.get()!.chooseTool('callout') })
    clickSheet(id, modelToSheet(view(id, 'view-top'), [15 + 2.5, 20, 50]))
    act(() => { drawingEditorPort.get()!.chooseTool('callout') })
    const made = dims(id).find((d) => d.hole !== undefined)
    expect(made, screen.queryByTestId('drawing-notice')?.textContent ?? 'no callout made').toBeDefined()
    await dimState(made!.id, 'current')
    // the tap is 10 deep in a 30 block: never M6x1.0 THRU, the drill is what goes through
    expect(dimEl(made!.id).getAttribute('data-text')).toBe('M6x1.0 X 10.00 DEEP / ⌀5.00 DRILL THRU')
    await act(async () => { await drawingEditorPort.get()!.exportSheet('pdf') })
    await act(async () => { await drawingEditorPort.get()!.exportSheet('dxf') })
    const pdf = new Uint8Array(await savedBlobs.find((b) => b.type === 'application/pdf')!.arrayBuffer())
    const dxf = await savedBlobs.find((b) => b.type === 'application/dxf')!.text()
    for (const line of ['M6x1.0 X 10.00 DEEP', '⌀5.00 DRILL THRU']) {
      expect(pdfTexts(pdf), `PDF has ${line}`).toContain(line)
      expect(dxfTexts(dxf), `DXF has ${line}`).toContain(line)
    }
    expect(pdfTexts(pdf).some((t) => t.includes('M6x1.0 THRU'))).toBe(false)
  }, 300_000)
})
