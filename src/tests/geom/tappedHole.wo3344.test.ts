// @vitest-environment jsdom
//
// WO-3344: a Tapped hole in Model. The operator picks Tapped and a thread in
// the Hole dialog; the feature's solid is the simple PILOT hole (so the kernel
// request, volume and every existing hole behaviour are unchanged) and the
// thread rides beside it as `thread` metadata. That metadata survives save and
// reopen, undo and redo, and an edit that moves the hole; turning the hole back
// to Simple drops it.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CommandHistory, ElementMap, FeatureDag, createModelSession, type ModelSession } from '../../doc'
import { LEGACY_MODEL_ITEM_ID, registerModelSession, resetDocumentHolder } from '../../doc/documentHolder'
import { modelCommands } from '../../lib/agent/commands'
import { loadDocumentArchive } from '../../doc/persist'
import { finalizeSeedArchive } from '../../doc/seedModelArchive'
import { createElement } from 'react'
import { HoleDialog, cosmeticThreadRings, type HoleDialogProps } from '../../components/model3d/dialogs/HoleDialog'

// .ts, so the dialog is mounted without JSX.
const dialog = (props: HoleDialogProps) => createElement(HoleDialog, props)

afterEach(() => {
  cleanup()
  resetDocumentHolder()
})

/** A session holding one built extrude F1 (model.extrude on a sketch region). */
async function sessionWithBody(): Promise<ModelSession> {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'SK1', kind: 'sketch', payload: { name: 'Sketch SK1', regions: [{ sketchId: 'SK1', loops: [] }] } })
  const session = createModelSession({ modelItemId: LEGACY_MODEL_ITEM_ID, dag, map: new ElementMap(), kernelOp: async () => ({ ok: true, diagnostics: [] }) })
  registerModelSession(session)
  const made = await modelCommands.run('model.extrude', { sketchId: 'SK1', distance: 10 }, {})
  if (!made.ok) throw new Error(made.message)
  return session
}

function commitField(testId: string, raw: string): void {
  const input = screen.getByTestId(testId).querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: raw } })
  fireEvent.blur(input)
}

function plateDag(): FeatureDag {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'extrude', name: 'Plate' } })
  return dag
}

function createTappedM5(dag: FeatureDag, history: CommandHistory): void {
  render(dialog({ dag, history, mode: 'create', ownerId: 'F1', faceId: 'F1:top', origin: { x: 10, y: 10, z: 10 }, normal: { x: 0, y: 0, z: 1 }, onApplied: vi.fn(), onClose: vi.fn() }))
  commitField('hole-blind-distance', '12')
  fireEvent.change(screen.getByTestId('hole-style-select'), { target: { value: 'tapped' } })
  fireEvent.change(screen.getByTestId('hole-thread-select'), { target: { value: 'M5x0.8' } })
  commitField('hole-tap-depth', '8')
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  cleanup()
}

describe('WO-3344 Tapped hole in the Hole dialog', () => {
  it('offers every thread series and fills the pilot from the thread', () => {
    const dag = plateDag()
    render(dialog({ dag, history: new CommandHistory(dag), mode: 'create', ownerId: 'F1', faceId: 'F1:top', origin: { x: 0, y: 0, z: 10 }, normal: { x: 0, y: 0, z: 1 }, onApplied: vi.fn(), onClose: vi.fn() }))
    expect(screen.queryByTestId('hole-thread-select')).toBeNull()
    fireEvent.change(screen.getByTestId('hole-style-select'), { target: { value: 'tapped' } })
    const select = screen.getByTestId('hole-thread-select') as HTMLSelectElement
    const groups = [...select.querySelectorAll('optgroup')].map((g) => g.label)
    expect(groups).toEqual(['Metric coarse', 'Metric fine', 'UNC', 'UNF', 'G (BSPP)', 'Rp'])
    fireEvent.change(select, { target: { value: 'G1/4' } })
    const pilot = screen.getByTestId('hole-diameter').querySelector('input') as HTMLInputElement
    expect(Number(pilot.value)).toBeCloseTo(11.8, 6)
    expect(screen.getByTestId('hole-tap-depth')).toBeTruthy()
    expect(Number((screen.getByTestId('hole-drill-point').querySelector('input') as HTMLInputElement).value)).toBe(118)
  })

  it('a tap deeper than the blind hole is named, not silently applied', () => {
    const dag = plateDag()
    render(dialog({ dag, history: new CommandHistory(dag), mode: 'create', ownerId: 'F1', faceId: 'F1:top', origin: { x: 0, y: 0, z: 10 }, normal: { x: 0, y: 0, z: 1 }, onApplied: vi.fn(), onClose: vi.fn() }))
    fireEvent.change(screen.getByTestId('hole-style-select'), { target: { value: 'tapped' } })
    commitField('hole-tap-depth', '9')
    expect(screen.getByTestId('hole-validation-error').textContent).toMatch(/deeper than the drilled hole/)
  })

  it('commits a pilot-sized simple hole with the thread beside it', () => {
    const dag = plateDag()
    const history = new CommandHistory(dag)
    createTappedM5(dag, history)
    const node = dag.getNode('F2')!
    expect(node.payload.style).toEqual({ kind: 'simple', diameter: 4.2 })
    expect(node.payload.depth).toEqual({ kind: 'blind', distance: 12 })
    expect(node.payload.thread).toEqual({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 118 })
  })

  it('save and reopen, undo and redo keep the thread', () => {
    const dag = plateDag()
    const history = new CommandHistory(dag)
    createTappedM5(dag, history)
    const reopened = loadDocumentArchive(finalizeSeedArchive(dag)).dag
    expect(reopened.getNode('F2')!.payload.thread).toEqual({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 118 })
    history.undo()
    expect(dag.getNode('F2')).toBeUndefined()
    history.redo()
    expect(dag.getNode('F2')!.payload.thread).toEqual({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 118 })
  })

  it('editing the hole (moving its seed) keeps the thread; going back to Simple drops it', () => {
    const dag = plateDag()
    const history = new CommandHistory(dag)
    createTappedM5(dag, history)

    render(dialog({ dag, history, mode: 'edit', featureId: 'F2', onApplied: vi.fn(), onClose: vi.fn() }))
    expect((screen.getByTestId('hole-style-select') as HTMLSelectElement).value).toBe('tapped')
    expect((screen.getByTestId('hole-thread-select') as HTMLSelectElement).value).toBe('M5x0.8')
    commitField('hole-seed-x', '25')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    cleanup()
    const moved = dag.getNode('F2')!
    expect(moved.payload.seed).toEqual({ x: 25, y: 10, z: 10 })
    expect(moved.payload.thread).toEqual({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 118 })
    history.undo()
    expect(dag.getNode('F2')!.payload.seed).toEqual({ x: 10, y: 10, z: 10 })
    expect(dag.getNode('F2')!.payload.thread).toEqual({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 118 })
    history.redo()

    render(dialog({ dag, history, mode: 'edit', featureId: 'F2', onApplied: vi.fn(), onClose: vi.fn() }))
    fireEvent.change(screen.getByTestId('hole-style-select'), { target: { value: 'simple' } })
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(dag.getNode('F2')!.payload.thread).toBeUndefined()
    expect(dag.getNode('F2')!.payload.style).toEqual({ kind: 'simple', diameter: 4.2 })
  })

  it('a hole that is not Tapped commits exactly the payload keys it did before', () => {
    const dag = plateDag()
    const history = new CommandHistory(dag)
    render(dialog({ dag, history, mode: 'create', ownerId: 'F1', faceId: 'F1:top', origin: { x: 0, y: 0, z: 10 }, normal: { x: 0, y: 0, z: 1 }, onApplied: vi.fn(), onClose: vi.fn() }))
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(Object.keys(dag.getNode('F2')!.payload).sort()).toEqual(
      ['depth', 'faceId', 'name', 'normal', 'opType', 'ownerId', 'placement', 'points', 'seed', 'style'],
    )
  })

  it('model.hole kind tapped writes the payload the dialog writes', async () => {
    const session = await sessionWithBody()
    const result = await modelCommands.run('model.hole', {
      ownerId: 'F1', faceId: 'face#top', seed: { x: 5, y: 7.5, z: 10 }, normal: { x: 0, y: 0, z: 1 },
      style: { kind: 'tapped', designation: 'M5x0.8', tapDepth: 8 }, depth: { kind: 'blind', distance: 12 },
    }, {})
    expect(result.ok, result.ok ? '' : result.message).toBe(true)
    const node = session.dag.getNode('F2')!
    expect(node.payload.style).toEqual({ kind: 'simple', diameter: 4.2 })
    expect(node.payload.thread).toEqual({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 118 })

    const refused = await modelCommands.run('model.hole', {
      ownerId: 'F2', faceId: 'face#top', seed: { x: 5, y: 7.5, z: 10 },
      style: { kind: 'tapped', designation: 'M5x0.8', tapDepth: 20 }, depth: { kind: 'blind', distance: 12 },
    }, {})
    expect(refused.ok).toBe(false)
    expect(refused.ok ? '' : refused.message).toMatch(/deeper than the drilled hole/)
  })
})

describe('WO-3344 the cosmetic thread a Tapped hole draws', () => {
  const holes = (extra: Record<string, unknown>) => ({
    opType: 'hole', ownerId: 'F1', faceId: 'top',
    points: [{ x: 10, y: 10, z: 10 }, { x: 50, y: 10, z: 10 }, { x: 50, y: 30, z: 10 }, { x: 10, y: 30, z: 10 }],
    style: { kind: 'simple', diameter: 4.2 }, depth: { kind: 'blind', distance: 9 }, normal: { x: 0, y: 0, z: 1 }, name: 'Hole F2',
    ...extra,
  })

  it('four M5 holes: a thread-major ring at each top and at the 7 mm tap depth', () => {
    const rings = cosmeticThreadRings(holes({ thread: { designation: 'M5x0.8', tapDepth: 7, drillPointDeg: 118 } }))
    expect(rings).toHaveLength(8)
    expect(rings.every(r => r.radius === 2.5)).toBe(true)
    expect(rings.slice(0, 2)).toEqual([
      { center: { x: 10, y: 10, z: 10 }, normal: { x: 0, y: 0, z: 1 }, radius: 2.5 },
      { center: { x: 10, y: 10, z: 3 }, normal: { x: 0, y: 0, z: 1 }, radius: 2.5 },
    ])
  })

  it('follows the face normal (a side face drills along -X)', () => {
    const rings = cosmeticThreadRings(holes({ points: [{ x: 60, y: 20, z: 5 }], normal: { x: 2, y: 0, z: 0 }, thread: { designation: 'G1/4', tapDepth: 10, drillPointDeg: 118 } }))
    expect(rings.map(r => r.center)).toEqual([{ x: 60, y: 20, z: 5 }, { x: 50, y: 20, z: 5 }])
    expect(rings[0].normal).toEqual({ x: 1, y: 0, z: 0 })
    expect(rings[0].radius).toBeCloseTo(13.157 / 2, 6)
  })

  it('a hole that is not Tapped draws nothing', () => {
    expect(cosmeticThreadRings(holes({}))).toEqual([])
    expect(cosmeticThreadRings(holes({ style: { kind: 'counterbore', diameter: 5, cbDiameter: 9, cbDepth: 5 }, thread: { designation: 'M5x0.8', tapDepth: 7, drillPointDeg: 118 } }))).toEqual([])
    expect(cosmeticThreadRings(holes({ thread: { designation: 'nope', tapDepth: 7, drillPointDeg: 118 } }))).toEqual([])
  })
})
