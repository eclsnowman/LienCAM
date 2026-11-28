// @vitest-environment jsdom
//
// P1-90 + P1-87 (the owner 11-22 18:20Z: "hover highlighting should work period ... it should not
// intermittently work"; functional walk #1864): in Design with no tool open, hover and click take the
// same pick (an edge near the pointer, else the face), and the Properties card names what is
// selected: a face, an edge, or a body clicked in the Bodies list. Nothing selected: the part's card.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { EMPTY_SNAPSHOT, setModelPort, type ModelSnapshot } from '../../ui2/model/modelPort'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { design } from '../../ui2/context-menu/editPart'
import { designPickOf, useDesignPick } from '../../store/designPick'
import { idleDesignPickHit } from '../../components/model3d/runtime/idlePick'
import type { PickHit, SelectionFilterMode } from '../../viewport3d'

const base = useCamStore.getState()
const bodies = [{ id: 'ex1', name: 'Extrude F1', visible: true }]
let undoPort: (() => void) | null = null
const port = (snap: Partial<ModelSnapshot>) => {
  undoPort?.()
  const shown: ModelSnapshot = { ...EMPTY_SNAPSHOT, loading: false, ...snap }
  undoPort = setModelPort({ snapshot: () => shown, subscribe: () => () => {}, actions: {} })
}

beforeEach(async () => {
  useCamStore.setState({
    project: { ...base.project, modelItems: [{ id: 'm-plate', name: 'Plate', documentState: 'empty' }] },
    workspace: 'part', activeModelItemId: null,
    openModelItem: async (id: string) => { useCamStore.setState({ workspace: 'part', activeModelItemId: id }) },
  } as never)
  await act(async () => { design.editPart({ partId: 'm-plate', partKind: 'model-item' }) })
})
afterEach(() => { cleanup(); undoPort?.(); undoPort = null; useDesignPick.getState().setPick(null); useCamStore.setState(base, true) })

describe('the Properties card names the Design selection (P1-87, P1-90)', () => {
  it('a body clicked in the Bodies list is named on the card, not the part', () => {
    port({ bodies, selectedId: 'ex1' })
    render(<FeatureCard />)
    expect(screen.queryByTestId('design-part-card')).toBeNull()
    const card = screen.getByTestId('model-selection-card')
    expect(card.getAttribute('data-kind')).toBe('body')
    expect(within(card).getByText('Extrude F1')).toBeTruthy()
  })

  it('nothing selected keeps the part card', () => {
    port({ bodies, selectedId: null })
    render(<FeatureCard />)
    expect(screen.getByTestId('design-part-card')).toBeTruthy()
  })

  it('an edge or face picked in the view is named with its body', () => {
    port({ bodies, selectedId: 'ex1' })
    act(() => useDesignPick.getState().setPick({ kind: 'edge', count: 1, bodyId: 'ex1' }))
    render(<FeatureCard />)
    let card = screen.getByTestId('model-selection-card')
    expect(card.getAttribute('data-kind')).toBe('edge')
    expect(within(card).getByText('Edge')).toBeTruthy()
    expect(within(card).getByText('Extrude F1')).toBeTruthy()
    act(() => useDesignPick.getState().setPick({ kind: 'face', count: 3, bodyId: 'ex1' }))
    card = screen.getByTestId('model-selection-card')
    expect(within(card).getByText('3 faces')).toBeTruthy()
  })
})

describe('hover and click take one pick (P1-90)', () => {
  const hit = (kind: 'edge' | 'face', id: string) => ({ kind, id, bodyId: 'ex1', distance: 1, point: { x: 0, y: 0, z: 0 } }) as unknown as PickHit
  it('an edge near the pointer wins over the face under it', () => {
    const asked: SelectionFilterMode[] = []
    const got = idleDesignPickHit((f) => { asked.push(f); return f === 'edge' ? hit('edge', 'e1') : hit('face', 'f1') })
    expect(got?.kind).toBe('edge')
    expect(asked).toEqual(['edge'])
  })
  it('no edge near: the face; nothing under the pointer: nothing', () => {
    expect(idleDesignPickHit((f) => (f === 'face' ? hit('face', 'f1') : null))?.kind).toBe('face')
    expect(idleDesignPickHit(() => null)).toBeNull()
  })
  it('a picked set is faces when any id is a face, else edges, with one body or none', () => {
    const kinds: Record<string, { kind: 'face' | 'edge'; bodyId: string }> = { f1: { kind: 'face', bodyId: 'a' }, e1: { kind: 'edge', bodyId: 'a' }, e2: { kind: 'edge', bodyId: 'b' } }
    const of = (id: string) => kinds[id] ?? null
    expect(designPickOf(['e1', 'f1'], of)).toEqual({ kind: 'face', count: 1, bodyId: 'a' })
    expect(designPickOf(['e1', 'e2'], of)).toEqual({ kind: 'edge', count: 2, bodyId: null })
    expect(designPickOf(['zz'], of)).toBeNull()
  })
})
