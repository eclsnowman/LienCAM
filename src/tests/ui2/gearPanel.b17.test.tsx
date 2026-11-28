// @vitest-environment jsdom
// Review B-17: with Gear armed in the part editor's sketch, the Properties card shows the gear's
// teeth and module. Old-fail: it said "Nothing selected" and the gear had no settings anywhere.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { createBlankSketch } from '../../lib/sketch/blankSketch'
import { sketcherToolStore, sketcherTools } from '../../lib/sketch/sketcher'
import { SketchSelectionCard } from '../../ui2/model/sketchSelectionCard'

afterEach(() => {
  cleanup()
  act(() => {
    sketchSessionStore.setState({ active: false, sketch: null, selectedIds: [] } as never)
    sketcherToolStore.setState({ tool: 'select', chain: null })
  })
})

describe('Review B-17: the gear panel in the part editor', () => {
  it('shows teeth and module while Gear is armed, and the module the click set', () => {
    const sketch = createBlankSketch('L1', () => 'x', 'Outline')
    act(() => {
      sketchSessionStore.setState({ active: true, sketch, selectedIds: [] } as never)
      sketcherToolStore.setState({ tool: 'gear', chain: null })
      sketcherTools.setGearParams({ teeth: 24, module: 1.5 })
    })
    render(<SketchSelectionCard sketch={sketch} />)
    expect(screen.getByTestId('gear-row')).toBeTruthy()
    const values = () => [...screen.getByTestId('gear-row').querySelectorAll('input')].map(i => i.value)
    expect(values().slice(0, 2)).toEqual(['24', '1.500'])
    act(() => { sketcherTools.setGearParams({ module: 0.662 }) })
    expect(values()[1]).toBe('0.662')
  })

  it('goes back to the selection card when another tool is armed', () => {
    const sketch = createBlankSketch('L1', () => 'x', 'Outline')
    act(() => { sketchSessionStore.setState({ active: true, sketch, selectedIds: [] } as never) })
    render(<SketchSelectionCard sketch={sketch} />)
    expect(screen.queryByTestId('gear-row')).toBeNull()
    expect(screen.getByTestId('model-sketch-card').textContent).toContain('Nothing selected')
  })
})
