// @vitest-environment jsdom
//
// Design redo step 2 proof (one part on screen), through modules ui/m2 already has, so the same
// command runs on the old source and fails there at an assertion:
// - Design's Browser lists no other part, and no other part's sketches;
// - the part bar is registered over the ribbon in both of Design's views.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { createWorkspaceRegistry, WorkspaceRegistryProvider } from '../../ui2/registry'
import { shellRegistration } from '../../ui2/registry/builtin'
import { RegistryBrowserCard } from '../../ui2/shell/cards'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { registration as sketchRegistration } from '../../ui2/sketch/registration'
import { act, within } from '@testing-library/react'
import { EMPTY_SNAPSHOT, setModelPort, type ModelSnapshot } from '../../ui2/model/modelPort'

const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const loop = (id: string) => ({ id, name: id, points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }], closed: true })
const dxf = (id: string, name: string, layer: string) =>
  ({ id, name, filename: name, type: 'dxf', format: 'dxf', loaded: true, boundingBox: box, ...pose, layers2d: [{ id: layer, name: `${name} layer`, visible: true, loops: [loop(layer)] }] })

beforeEach(() => {
  useCamStore.setState({
    project: { ...base.project, modelItems: [{ id: 'm-bracket', name: 'Bracket', documentState: 'empty' }, { id: 'm-cover', name: 'Cover', documentState: 'empty' }], geometry: [dxf('g-sign', 'Sign', 'S0'), dxf('g-plate', 'Plate', 'P0')] } as never,
    workspace: 'part', activeModelItemId: 'm-bracket', activeSketch: null,
  })
})
afterEach(() => { cleanup(); useCamStore.setState(base, true) })

describe('Design redo step 2 proof: one part on screen', () => {
  it('the Browser of the open part names no other part', () => {
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    registry.register(modelRegistration)
    registry.register(sketchRegistration)
    render(<WorkspaceRegistryProvider registry={registry}><RegistryBrowserCard workspace="model" testId="browser" /></WorkspaceRegistryProvider>)
    const card = screen.getByTestId('browser')
    expect(card.textContent).toContain('Bracket')
    for (const other of ['Cover', 'Sign', 'Plate']) expect(card.textContent, `${other} is another part`).not.toContain(other)
  })

  // One part editor (#286): the open part's tree holds its own sketch steps only. Option C (11-05,
  // rule 7 repin): one list, so the sketch is a Steps row (no Sketches group)
  it('a 2D part\'s sketch list holds its own sketches only', () => {
    const snap: ModelSnapshot = { ...EMPTY_SNAPSHOT, loading: false, features: [
      { id: 'SK1', kind: 'sketch', name: 'Sketch on XY', suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false },
    ] }
    setModelPort({ snapshot: () => snap, subscribe: () => () => {}, actions: {} })
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    registry.register(modelRegistration)
    registry.register(sketchRegistration)
    act(() => { render(<WorkspaceRegistryProvider registry={registry}><RegistryBrowserCard workspace="model" testId="browser" /></WorkspaceRegistryProvider>) })
    const group = screen.getByTestId('model-section-steps')
    expect(within(group).queryAllByTestId(/^model-step-(?!hide-|more-|folder)/).map(r => r.getAttribute('data-testid'))).toEqual(['model-step-SK1'])
    expect(group.textContent, 'Plate is another part').not.toContain('Plate')
    expect(group.textContent, 'Sign is another part').not.toContain('Sign')
  })

  it('no part bar is drawn over the ribbon (option C, 11-05)', () => {
    expect((modelRegistration.viewOverlays ?? []).filter(o => o.id.endsWith('-partbar'))).toEqual([])
  })
})
