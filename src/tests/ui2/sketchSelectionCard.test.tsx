// @vitest-environment jsdom
// One part editor (11-02): with a sketch open in the part editor, Properties speaks for the sketch's
// selection. Old-fail: the card said "Nothing selected" while 32 lines were picked.
import type React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { createBlankSketch } from '../../lib/sketch/blankSketch'
import type { Sketch, SketchEntity } from '../../lib/sketch/types'

const line = (id: string): SketchEntity => ({ id, kind: 'line', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } } as unknown as SketchEntity)
const circle = (id: string): SketchEntity => ({ id, kind: 'circle', center: { x: 0, y: 0 }, radius: 2 } as unknown as SketchEntity)

afterEach(() => { cleanup(); act(() => { sketchSessionStore.setState({ active: false, sketch: null, selectedIds: [] } as never) }) })

describe('the part editor Properties card speaks for the sketch selection', () => {
  it('counts what is picked by kind and names its layer', async () => {
    const card: unknown = await import('../../ui2/model/sketchSelectionCard').catch(() => ({}))
    const Card = (card as { SketchSelectionCard?: (p: { sketch: Sketch }) => React.ReactElement }).SketchSelectionCard
    expect(typeof Card).toBe('function')
    const sketch: Sketch = { ...createBlankSketch('L1', () => 'x', 'Outline'), entities: [line('a'), line('b'), circle('c')] }
    act(() => { sketchSessionStore.setState({ active: true, sketch, selectedIds: [] } as never) })
    const C = Card!
    render(<C sketch={sketch} />)
    expect(screen.getByTestId('model-sketch-card').textContent).toContain('Nothing selected')
    act(() => { sketchSessionStore.setState({ selectedIds: ['a', 'b', 'c'] }) })
    expect(screen.getByTestId('model-sketch-selected').textContent).toContain('3 items')
    expect(screen.getByTestId('model-sketch-lines').textContent).toContain('2')
    expect(screen.getByTestId('model-sketch-circles').textContent).toContain('1')
    expect(screen.getByTestId('model-sketch-layer').textContent).toContain('Outline')
  })
})
