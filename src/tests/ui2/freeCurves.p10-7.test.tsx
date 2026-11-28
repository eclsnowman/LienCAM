// @vitest-environment jsdom
// P10-7: the curves that can still move, in the part editor's sketch card and as a pure list.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { createBlankSketch } from '../../lib/sketch/blankSketch'
import type { Sketch, SketchEntity } from '../../lib/sketch/types'
import { freeCurves } from '../../ui2/sketch/freeCurves'
import { SketchSelectionCard } from '../../ui2/model/sketchSelectionCard'

const line = (id: string, extra: object = {}): SketchEntity => ({ id, kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, ...extra } as unknown as SketchEntity)
const sketchOf = (entities: SketchEntity[], status: Sketch['solveStatus']): Sketch =>
  ({ ...createBlankSketch('L1', () => 'x', 'Outline'), entities, solveStatus: status })

afterEach(() => { cleanup(); act(() => { sketchSessionStore.setState({ active: false, sketch: null, selectedIds: [], solverAvailability: 'ready' } as never) }) })

describe('P10-7 free curves', () => {
  it('lists only real curves the solver did not fully define', () => {
    const sk = sketchOf([line('a'), line('b'), line('c', { construction: true }), line('d', { provenance: 'projected' }), line('e')], null)
    const status = { dof: 3, conflicting: [], redundant: [], fullyDefinedEntities: ['a'] }
    expect(freeCurves(sk, status).map(c => c.id)).toEqual(['b', 'e'])
    expect(freeCurves(sk, { ...status, dof: 0 })).toEqual([])
    expect(freeCurves(sk, { ...status, fullyDefinedEntities: undefined })).toEqual([])
  })

  it('the part editor card lists them, and pressing one selects it', () => {
    const sk = sketchOf([line('a'), line('b'), line('c')], { dof: 2, conflicting: [], redundant: [], fullyDefinedEntities: ['a'] })
    act(() => { sketchSessionStore.setState({ active: true, sketch: sk, selectedIds: [], solverAvailability: 'ready' } as never) })
    render(<SketchSelectionCard sketch={sk} />)
    // not up until he presses to see what is unconstrained
    expect(screen.queryByTestId('sketch-free-curves')).toBeNull()
    fireEvent.click(screen.getByTestId('sketch-free-toggle'))
    expect(screen.getByTestId('sketch-free-curves')).toBeTruthy()
    expect(screen.queryByTestId('sketch-free-curve-a')).toBeNull()
    fireEvent.click(screen.getByTestId('sketch-free-curve-c'))
    expect(sketchSessionStore.getState().selectedIds).toEqual(['c'])
  })

  it('the part editor card shows no list while the solver is not ready', () => {
    const sk = sketchOf([line('a')], { dof: 2, conflicting: [], redundant: [], fullyDefinedEntities: [] })
    act(() => { sketchSessionStore.setState({ active: true, sketch: sk, selectedIds: [], solverAvailability: 'loading' } as never) })
    render(<SketchSelectionCard sketch={sk} />)
    expect(screen.queryByTestId('sketch-free-curves')).toBeNull()
  })
})
