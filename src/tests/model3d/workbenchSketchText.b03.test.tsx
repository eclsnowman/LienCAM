// @vitest-environment jsdom
//
// B-03 (workflow review): in the part editor, the ribbon's Text tool placed nothing on a click, and
// the letters typed next went to the shortcut map ('E' switched to Extend). The part editor's sketch
// document port answered every text command with a no-op, so `SketchTextInput` (the invisible input
// that takes the keyboard while a text is being typed) never mounted.
//
// These drive the part editor's two sketch ports and the shared `SketchTextInput` the way the Text
// tool does: a click calls `placeText`, the input takes the keys, Enter / Esc / click-away end it.
// CAM's rules carry over (commitSketchTextEdit / cancelSketchTextEdit in src/store/index.ts): place
// + type is ONE undo step, an empty placement is removed with a notice, Esc keeps typed work, and
// Esc on an existing text reverts it.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'

// jsdom's localStorage is broken under vitest's node flags and the CAM store (whose Text options
// the placement reads) uses persist(); install an in-memory shim BEFORE importing anything.
const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})
vi.stubGlobal('requestAnimationFrame', () => 0)
vi.stubGlobal('cancelAnimationFrame', () => undefined)

const { CommandHistory, FeatureDag, RegenScheduler, ElementMap } = await import('../../doc')
const { BASE_PLANE_FRAMES, seedGenesisNodes } = await import('../../components/model3d/workbench/basePlanes')
const { sketchSessionStore } = await import('../../components/model3d/workbench/sketchSessionStore')
const { workbenchSketchDocumentPort: doc, __resetSketchDocumentPort, syncSketchSessionFromDag } =
  await import('../../components/model3d/workbench/workbenchSketchDocumentPort')
const { workbenchOverlaysPort } = await import('../../components/model3d/workbench/workbenchOverlaysPort')
const { SketchTextInput } = await import('../../lib/sketch/sketcher/overlays/SketchTextInput')
const { useCamStore } = await import('../../store')
import type { Sketch, SketchTextEntity } from '../../lib/sketch/types'

const NODE = 'sketch3d:s1'

function baseSketch(extra: Sketch['entities'] = []): Sketch {
  return {
    id: 's1', layers: [{ id: 'workbench', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
    currentLayerId: 'workbench',
    entities: [{ id: 'l1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 40, y: 0 } }, ...extra],
    constraints: [], dimensions: [], solveStatus: null,
  }
}

let dag: InstanceType<typeof FeatureDag>
let history: InstanceType<typeof CommandHistory>
let notices: string[]
let repaints = 0

function open(initial: Sketch = baseSketch()): void {
  dag = new FeatureDag()
  seedGenesisNodes(dag)
  history = new CommandHistory(dag)
  dag.insertNode({
    id: NODE, kind: 'sketch', consumes: [], refs: [],
    payload: { sketch: initial, externalRefs: [], dimensionDiagnostics: [] },
  }, dag.featureOrder().length)
  notices = []
  repaints = 0
  sketchSessionStore.bindDeps({
    dag, history, scheduler: new RegenScheduler(dag, new ElementMap()), wrapper: null,
    notice: (m) => { notices.push(m) },
    onDocumentChanged: () => { repaints++ },
    onHistoryStep: () => {},
  })
  sketchSessionStore.begin(NODE, BASE_PLANE_FRAMES.xy, initial)
}

/** The texts in the document of record (the dag payload), by string. */
function savedTexts(): string[] {
  const s = dag.getNode(NODE)!.payload.sketch as Sketch
  return s.entities.filter((e): e is SketchTextEntity => e.kind === 'text').map((e) => e.text)
}
function liveText(id: string): SketchTextEntity | undefined {
  const e = sketchSessionStore.getState().sketch!.entities.find((x) => x.id === id)
  return e?.kind === 'text' ? e : undefined
}
function input(): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>('input.sketch-text-input')
  expect(el, 'the text input mounts while a text is being typed').not.toBeNull()
  return el!
}
function undo(): void { history.undo(); syncSketchSessionFromDag() }
function redo(): void { history.redo(); syncSketchSessionFromDag() }

beforeEach(() => {
  sketchSessionStore.__reset()
  __resetSketchDocumentPort()
  useCamStore.setState({
    sketchTextHeight: 8, sketchTextRotationDeg: 0, sketchTextStyle: 'single-line',
    sketchTextMirrored: false, sketchTextLetterSpacing: 0,
  })
})
afterEach(() => {
  cleanup()
  sketchSessionStore.__reset()
  __resetSketchDocumentPort()
})

describe('B-03: the Text tool in the part editor', () => {
  it('a click places a text, the input takes the keyboard, typing fills it and Enter keeps it', () => {
    open()
    render(<SketchTextInput port={workbenchOverlaysPort} />)
    act(() => { doc.placeText({ x: 5, y: -12 }, null, 0, 'free', false) })

    const id = sketchSessionStore.getState().textEditId
    expect(id, 'the click opens a text edit').not.toBeNull()
    expect(liveText(id!)).toMatchObject({ text: '', at: { x: 5, y: -12 }, height: 8, fontStyle: 'single-line' })
    // the input that keeps letters away from the shortcut map has the focus
    expect(document.activeElement).toBe(input())
    // the layer tints the text being typed and draws its caret
    expect(sketchSessionStore.getViewState()).toMatchObject({ editingId: id, caretIndex: 0 })

    act(() => { fireEvent.change(input(), { target: { value: 'MILL' } }) })
    expect(liveText(id!)?.text).toBe('MILL')
    expect(savedTexts()).toEqual(['MILL'])

    act(() => { fireEvent.keyDown(input(), { key: 'Enter' }) })
    expect(sketchSessionStore.getState().textEditId).toBeNull()
    expect(document.querySelector('input.sketch-text-input')).toBeNull()
    expect(savedTexts()).toEqual(['MILL'])
    expect(history.size(), 'place + type is one undo step').toBe(1)

    undo()
    expect(savedTexts()).toEqual([])
    expect(sketchSessionStore.getState().sketch!.entities.some((e) => e.kind === 'text')).toBe(false)
    redo()
    expect(savedTexts()).toEqual(['MILL'])
  })

  it('an empty placement is removed with a notice and costs no undo step', () => {
    open()
    act(() => { doc.placeText({ x: 0, y: 0 }, null, 0, 'free', false) })
    act(() => { doc.commitTextEdit() })
    expect(savedTexts()).toEqual([])
    expect(history.size()).toBe(0)
    expect(notices).toContain('Empty text discarded')

    act(() => { doc.placeText({ x: 0, y: 0 }, null, 0, 'free', false) })
    act(() => { workbenchOverlaysPort.setTextValue('   ') })
    act(() => { doc.cancelTextEdit() })
    expect(savedTexts()).toEqual([])
    expect(history.size()).toBe(0)
  })

  it('Esc on a typed placement keeps the text', () => {
    open()
    render(<SketchTextInput port={workbenchOverlaysPort} />)
    act(() => { doc.placeText({ x: 0, y: 0 }, null, 0, 'free', false) })
    act(() => { fireEvent.change(input(), { target: { value: 'AB' } }) })
    act(() => { fireEvent.keyDown(input(), { key: 'Escape' }) })
    expect(sketchSessionStore.getState().textEditId).toBeNull()
    expect(savedTexts()).toEqual(['AB'])
    expect(history.size()).toBe(1)
  })

  it('editing an existing text: Esc reverts it, Enter keeps the change as one undo step', () => {
    const tx: SketchTextEntity = { id: 'tx', kind: 'text', construction: false, at: { x: 1, y: 2 }, text: 'OLD', height: 6, rotation: 0, fontStyle: 'single-line' }
    open(baseSketch([tx]))
    render(<SketchTextInput port={workbenchOverlaysPort} />)

    act(() => { doc.editText('tx') })
    expect(sketchSessionStore.getState().textCaretIndex).toBe(3)
    act(() => { fireEvent.change(input(), { target: { value: 'OLDER' } }) })
    expect(savedTexts()).toEqual(['OLDER'])
    act(() => { fireEvent.keyDown(input(), { key: 'Escape' }) })
    expect(savedTexts()).toEqual(['OLD'])
    expect(history.size(), 'a reverted edit costs no undo step').toBe(0)

    act(() => { doc.editText('tx') })
    act(() => { fireEvent.change(input(), { target: { value: 'NEW' } }) })
    act(() => { fireEvent.keyDown(input(), { key: 'Enter' }) })
    expect(savedTexts()).toEqual(['NEW'])
    expect(history.size()).toBe(1)
    undo()
    expect(savedTexts()).toEqual(['OLD'])
  })

  it('the caret follows the input, and a caret move repaints the layer', () => {
    open()
    act(() => { doc.placeText({ x: 0, y: 0 }, null, 0, 'free', false) })
    act(() => { workbenchOverlaysPort.setTextValue('ABC') })
    const before = repaints
    act(() => { workbenchOverlaysPort.setTextCaretIndex(1) })
    expect(sketchSessionStore.getViewState().caretIndex).toBe(1)
    expect(repaints).toBeGreaterThan(before)
  })

  it('a text placed on a curve binds to it, and the anchor pill changes it', () => {
    open()
    const line = sketchSessionStore.getState().sketch!.entities.find((e) => e.id === 'l1')!
    act(() => { doc.placeText({ x: 10, y: 0 }, line, 10, 'free', false) })
    const id = sketchSessionStore.getState().textEditId!
    expect(liveText(id)).toMatchObject({ pathId: 'l1', pathOffsetMm: 10, pathAlign: 'free', pathFlip: false })
    act(() => { workbenchOverlaysPort.setTextValue('ON') })
    act(() => { workbenchOverlaysPort.setTextPathAlignById(id, 'center') })
    act(() => { workbenchOverlaysPort.setTextMirrorById(id, true) })
    expect(liveText(id)).toMatchObject({ pathAlign: 'center', mirrored: true })
    act(() => { doc.commitTextEdit() })
    expect(history.size()).toBe(1)
  })

  it('leaving the sketch with a text still being typed does not keep the edit open', () => {
    open()
    act(() => { doc.placeText({ x: 0, y: 0 }, null, 0, 'free', false) })
    act(() => { workbenchOverlaysPort.setTextValue('X') })
    act(() => { sketchSessionStore.end() })
    expect(sketchSessionStore.getState().textEditId).toBeNull()
    open()
    expect(doc.getTextEditId()).toBeNull()
  })
})
