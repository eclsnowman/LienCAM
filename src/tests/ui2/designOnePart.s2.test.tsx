// @vitest-environment jsdom
//
// Design redo step 2 (one part on screen, approved plan 11-01): Design edits one part at a time.
// - Option C (the owner 11-05): no part bar and no part-level Done; the part stays open while its
//   sketches open and close, until another part or the Design home takes its place.
// - The Browser lists only the open part's sketches; the view hides every other part.
// - closePart (the Design home's way back) keeps the changes and closes the part. Revert part, after
//   a confirm, puts the part back as it opened and stays in it (a part made by New part in this
//   visit is removed). Architect order B (11-03): it asks only when the visit changed something.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import { ModelTitle } from '../../ui2/model/ModelSwitcher'
import { createWorkspaceRegistry, WorkspaceRegistryProvider } from '../../ui2/registry'
import { shellRegistration } from '../../ui2/registry/builtin'
import { RegistryBrowserCard } from '../../ui2/shell/cards'
import { registration as sketchRegistration } from '../../ui2/sketch/registration'
import { designFocusHiddenIds, openPartId, openPartVisit, noteNewPart, partOfSketchRow, rowsOfOpenPart } from '../../ui2/model/openPart'
import { closePart, restoredGeometry, revertPart } from '../../ui2/model/partActions'
import { design } from '../../ui2/context-menu/editPart'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelSnapshot } from '../../ui2/model/modelPort'

const b = (key: string, vars?: Record<string, string>) => resolveMessage(`ui2-design.s2:${key}` as MessageKey, vars)
const d = (key: string, vars?: Record<string, string>) => resolveMessage(`ui2-design.m3b6:${key}` as MessageKey, vars)
const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const loop = (id: string) => ({ id, name: id, points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }], closed: true })
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, loaded: true, boundingBox: box, ...pose, ...over }) as unknown as ImportedGeometry

/** Bracket (made in Design: a body and a sketch row of its own) is in Setup A; Sign.dxf and
 *  Plate.dxf are 2D parts; Housing.step is a solid. */
function project() {
  const setup = (id: string, name: string, partLinks: unknown[]) => ({
    id, name, notes: '', operations: [], partLinks,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  })
  return {
    ...base.project,
    modelItems: [{ id: 'm-bracket', name: 'Bracket', documentState: 'empty' }],
    geometry: [
      geo('g-bracket', 'Bracket body', 'model', { modelItemId: 'm-bracket', modelBody: { bodyId: 'b1' } }),
      geo('g-bracket-sketch', 'Bracket', 'sketch', { type: 'sketch', partItemId: 'm-bracket', layers2d: [{ id: 'BL', name: 'Bracket outline', visible: true, loops: [loop('bl')] }] }),
      geo('g-sign', 'Sign.dxf', 'dxf', { type: 'dxf', layers2d: [{ id: 'S0', name: 'Cut', visible: true, loops: [loop('s1')] }, { id: 'S1', name: 'Engrave', visible: true, loops: [loop('s2')] }] }),
      geo('g-plate', 'Plate.dxf', 'dxf', { type: 'dxf', layers2d: [{ id: 'P0', name: 'Plate outline', visible: true, loops: [loop('p1')] }] }),
      geo('g-housing', 'Housing.step', 'step'),
    ],
    setups: [setup('s-a', 'Setup A', [{ id: 'l1', partId: 'm-bracket', partKind: 'model-item', pose, turn: 'none' }])],
    activeSetupId: 's-a',
  } as never
}

const openModelItem = vi.fn(async (id: string) => { useCamStore.setState({ workspace: 'part', activeModelItemId: id }) })
const finishModelItem = vi.fn(async () => { useCamStore.setState({ workspace: 'cam' }) })
const removeModelItem = vi.fn()
const sketchOn = (geoId: string, layerId: string) => useCamStore.setState({
  workspace: 'cam', activeSketch: { layerId, ownerGeometryId: geoId, entities: [] } as never,
  viewer: { ...useCamStore.getState().viewer, mode: 'sketch' },
})

beforeEach(() => {
  openModelItem.mockClear(); finishModelItem.mockClear(); removeModelItem.mockClear()
  useCamStore.setState({
    project: project(), activeSketch: null, workspace: 'cam', activeModelItemId: null,
    viewer: { ...base.viewer, mode: 'setup' },
    openModelItem, finishModelItem, removeModelItem,
  } as never)
})
afterEach(() => { cleanup(); useCamStore.setState(base, true) })

describe('Design redo step 2: the open part', () => {
  it('the model view\'s part is the open part; a 2D part opens with one of its sketches and stays open when the sketch closes', () => {
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-bracket' }) })
    expect(openPartId()).toBe('m-bracket')
    act(() => { sketchOn('g-sign', 'S1') })
    expect(openPartId()).toBe('g-sign')
    act(() => { useCamStore.setState({ activeSketch: null }) })
    expect(openPartId(), 'the part stays open between its sketches').toBe('g-sign')
  })

  it('a sketch row belongs to its part: a model item\'s own sketch row, a drawing, a layer of an older shared sketch', () => {
    const p = useCamStore.getState().project
    expect(partOfSketchRow(p, 'g-bracket-sketch', 'BL')).toBe('m-bracket')
    expect(partOfSketchRow(p, 'g-sign', 'S0')).toBe('g-sign')
    expect(partOfSketchRow({ geometry: [geo('c', 'Sketches', 'sketch')], modelItems: [] }, 'c', 'L1')).toBe('c/L1')
    expect(rowsOfOpenPart(p, 'm-bracket').map(g => g.id)).toEqual(['g-bracket', 'g-bracket-sketch'])
  })
})

describe('Design redo step 2: only the open part on screen', () => {
  // One part editor (#286): the live Browser's Sketches group of the open part lists that part's own
  // sketch steps (the model it is editing); no other part's drawing or sketch layer is ever a row
  const sketchStep = (id: string, name: string): FeatureRow =>
    ({ id, kind: 'sketch', name, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false })
  function liveSketchRows(features: FeatureRow[]): string[] {
    const snap: ModelSnapshot = { ...EMPTY_SNAPSHOT, loading: false, features }
    setModelPort({ snapshot: () => snap, subscribe: () => () => {}, actions: {} })
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    registry.register(modelRegistration)
    registry.register(sketchRegistration)
    render(<WorkspaceRegistryProvider registry={registry}><RegistryBrowserCard workspace="model" testId="browser" /></WorkspaceRegistryProvider>)
    // option C (11-05, rule 7 repin): one list; a sketch is a Steps row once (no Sketches group)
    return within(screen.getByTestId('model-section-steps')).queryAllByTestId(/^model-step-(?!hide-|more-|folder)/).map(r => r.getAttribute('data-testid') ?? '')
  }

  it('the Browser lists the open part\'s sketches only, never another part\'s', () => {
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-bracket' }) })
    expect(liveSketchRows([sketchStep('SK1', 'Sketch on XY')])).toEqual(['model-step-SK1'])
    const group = screen.getByTestId('model-section-steps')
    for (const other of ['Cut', 'Engrave', 'Plate outline']) expect(group.textContent, `${other} is another part's`).not.toContain(other)
  })

  it('a part made in Design lists its own sketch row in the model view', () => {
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-bracket' }) })
    expect(liveSketchRows([sketchStep('SK1', 'Bracket outline'), sketchStep('SK2', 'Sketch on XZ')])).toEqual(['model-step-SK1', 'model-step-SK2'])
  })

  it('the sketch editor\'s view hides every row that is not the open part\'s; other views hide nothing more', () => {
    const p = useCamStore.getState().project
    expect(designFocusHiddenIds(p, 'sketch', 'g-sign')).toEqual(['g-bracket', 'g-bracket-sketch', 'g-plate', 'g-housing'])
    expect(designFocusHiddenIds(p, 'sketch', 'm-bracket')).toEqual(['g-sign', 'g-plate', 'g-housing'])
    expect(designFocusHiddenIds(p, 'setup', 'g-sign')).toBeNull()
    expect(designFocusHiddenIds(p, 'sketch', null)).toBeNull()
  })
})

// Option C (the owner 11-05, rule 7 repin): there is no part bar and no part-level Done. The bar's
// tests became the part card's (partEditorOptionC.test.tsx); Done is closePart, the Design home's
// way back; Discard is Revert part, which stays in the part.
describe('Option C: no part bar', () => {
  it('no part bar is drawn in either of Design\'s views', () => {
    expect((modelRegistration.viewOverlays ?? []).filter(o => o.id.endsWith('-partbar'))).toEqual([])
  })
})

// Architect order B (the owner 11-03: the red Discard and green Done "don't match the UI feel"): the
// sketch's exit pairs are kit buttons in house style. Finish is the primary; Cancel is quiet; no
// status colour (green --ok, red --err) is painted on either.
describe('Architect order B: the exit pairs are house-style kit buttons', () => {
  it('no stylesheet paints a status colour on the sketch exit pairs', () => {
    const css = [readFileSync('src/ui2/model/model.css', 'utf8'), readFileSync('src/ui2/sketch/sketch.css', 'utf8')].join('\n')
    const rules = css.split('}').filter(r => /ui2-model-sketch-exit|ui2-sketch-exit/.test(r))
    expect(rules.length).toBeGreaterThan(0)
    for (const r of rules) expect(r, r.trim()).not.toMatch(/var\(--(ok|err)\b|data-emphasis=['"]danger/)
  })
})

describe('Option C: closing a part (the Design home) and Revert part', () => {
  it('closePart keeps the model, closes the part and goes back to the setup Design was entered from', async () => {
    await act(async () => { design.editPart({ partId: 'm-bracket', partKind: 'model-item' }) })
    expect(openPartId()).toBe('m-bracket')
    await act(async () => { await closePart() })
    expect(finishModelItem).toHaveBeenCalledTimes(1)
    expect(openPartId()).toBeNull()
    const s = useCamStore.getState()
    expect(s.workspace).toBe('cam')
    expect(s.viewer.mode).toBe('setup')
  })

  it('closePart on a 2D part finishes its open sketch and leaves Design with no part open', async () => {
    const finishSketch = vi.fn(() => { useCamStore.setState({ activeSketch: null }) })
    useCamStore.setState({ finishSketch })
    act(() => { sketchOn('g-sign', 'S0') })
    await act(async () => { await closePart() })
    expect(finishSketch).toHaveBeenCalledTimes(1)
    expect(openPartId()).toBeNull()
    expect(useCamStore.getState().viewer.mode).toBe('sketch')
  })

  // Architect order B (2026-11-03): Revert asks first only when the visit changed something.
  it('Revert on a changed part asks first; Keep editing changes nothing', async () => {
    const requestConfirm = vi.fn(async () => false)
    useCamStore.setState({ requestConfirm })
    act(() => { sketchOn('g-sign', 'S0') })
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === 'g-sign' ? { ...g, layers2d: g.layers2d?.slice(0, 1) } : g) } }))
    })
    let result = true
    await act(async () => { result = await revertPart() })
    expect(result).toBe(false)
    expect(requestConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: b('revertTitle', { name: 'Sign.dxf' }), confirmLabel: b('revert'), cancelLabel: b('keepEditing'), tone: 'danger' }))
    expect(openPartId()).toBe('g-sign')
  })

  it('Revert on an unchanged part asks nothing and leaves it open', async () => {
    const requestConfirm = vi.fn(async () => false)
    useCamStore.setState({ requestConfirm })
    act(() => { sketchOn('g-sign', 'S0') })
    let result = false
    await act(async () => { result = await revertPart() })
    expect(requestConfirm).not.toHaveBeenCalled()
    expect(result).toBe(true)
    expect(openPartId()).toBe('g-sign')
    expect(useCamStore.getState().consoleEvents.at(-1)?.message).toBe(b('nothingToRevert'))
  })

  it('Revert puts a 2D part back as it opened and says so', async () => {
    const cancelActiveSketch = vi.fn(() => { useCamStore.setState({ activeSketch: null }) })
    const editPart = vi.spyOn(design, 'editPart').mockImplementation(() => {})
    useCamStore.setState({ requestConfirm: vi.fn(async () => true), cancelActiveSketch })
    act(() => { sketchOn('g-sign', 'S0') })
    const before = useCamStore.getState().project.geometry.find(g => g.id === 'g-sign')
    // an edit in this visit: a layer is removed
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => g.id === 'g-sign' ? { ...g, layers2d: g.layers2d?.slice(0, 1) } : g) } }))
    })
    await act(async () => { await revertPart() })
    expect(cancelActiveSketch).toHaveBeenCalledTimes(1)
    const after = useCamStore.getState().project.geometry
    expect(after.find(g => g.id === 'g-sign')).toBe(before)
    expect(after.map(g => g.id), 'order kept').toEqual(['g-bracket', 'g-bracket-sketch', 'g-sign', 'g-plate', 'g-housing'])
    // it opens the part again, as it now is
    expect(editPart).toHaveBeenCalledWith({ partId: 'g-sign', partKind: 'geometry' })
    expect(useCamStore.getState().consoleEvents.at(-1)?.message).toBe(b('revertedLine', { name: 'Sign.dxf' }))
    editPart.mockRestore()
  })

  it('Revert on a part New part made in this visit removes it', async () => {
    useCamStore.setState(s => ({ requestConfirm: vi.fn(async () => true), project: { ...s.project, modelItems: [...(s.project.modelItems ?? []), { id: 'm-new', name: 'Part 2', documentState: 'empty' }], geometry: [...s.project.geometry, geo('g-new', 'Part 2 body', 'model', { modelItemId: 'm-new' })] } }) as never)
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-new' }) })
    noteNewPart('m-new')
    expect(openPartVisit()?.fresh).toBe(true)
    await act(async () => { await revertPart() })
    expect(removeModelItem).toHaveBeenCalledWith('m-new')
    expect(openPartId()).toBeNull()
    expect(useCamStore.getState().consoleEvents.at(-1)?.message).toBe(b('removedNewLine', { name: 'Part 2' }))
  })

  it('restoring a model\'s rows drops rows made since and puts back rows removed since', () => {
    const p = useCamStore.getState().project
    const visit = { partId: 'm-bracket', projectId: p.id, rows: rowsOfOpenPart(p, 'm-bracket'), record: p.modelItems?.[0], archive: undefined, fresh: false }
    const now = [...p.geometry.filter(g => g.id !== 'g-bracket-sketch'), geo('g-bracket-2', 'Bracket body 2', 'model', { modelItemId: 'm-bracket' })]
    expect(restoredGeometry(now, visit).map(g => g.id)).toEqual(['g-bracket', 'g-sign', 'g-plate', 'g-housing', 'g-bracket-sketch'])
  })
})

describe('Design redo step 2 (audit 3): the switch\'s badge follows the loaded model', () => {
  const portWith = (snap: Partial<ModelSnapshot>) => {
    const shown: ModelSnapshot = { ...EMPTY_SNAPSHOT, ...snap }
    return setModelPort({ snapshot: () => shown, subscribe: () => () => {}, actions: {} })
  }
  const badge = () => screen.queryByTestId('part-badge')?.textContent ?? null
  // a model whose body rows are not yet written to the project (an older project's model) reads 2D from its rows
  const legacy = () => useCamStore.setState(s => ({ workspace: 'part', activeModelItemId: 'm-old', project: { ...s.project, modelItems: [...(s.project.modelItems ?? []), { id: 'm-old', name: 'Project Model', documentState: 'loaded' }] } }) as never)

  it('no badge while the model loads', () => {
    const undo = portWith({ loading: true })
    act(() => { legacy() })
    render(<ModelTitle />)
    expect(badge()).toBeNull()
    undo()
  })

  it('a loaded model with bodies reads 3D, though its rows hold no body yet', () => {
    const undo = portWith({ loading: false, bodies: [{ id: 'b1', name: 'Body 1', visible: true }] as never })
    act(() => { legacy() })
    render(<ModelTitle />)
    expect(badge()).toBe(d('badge3d'))
    undo()
  })
})

describe('Design redo step 2 (audit 4), changed by step 3 (architect decision, audit of #271): leaving Design by another tab keeps the part open', () => {
  it('a top tab out of Design keeps it open, so coming back resumes it', async () => {
    act(() => { sketchOn('g-sign', 'S0') })
    expect(openPartId()).toBe('g-sign')
    act(() => { useCamStore.setState({ activeSketch: null, viewer: { ...useCamStore.getState().viewer, mode: 'toolpath' } }) })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    expect(openPartId()).toBe('g-sign')
  })

  it('opening a sketch from the model view passes through a CAM state and keeps the same visit', async () => {
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-bracket' }) })
    const visit = openPartVisit()
    act(() => {
      useCamStore.setState({ workspace: 'cam', viewer: { ...useCamStore.getState().viewer, mode: 'setup' } })
      sketchOn('g-bracket-sketch', 'BL')
    })
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    expect(openPartId()).toBe('m-bracket')
    expect(openPartVisit()).toBe(visit)
  })
})
