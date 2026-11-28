// @vitest-environment jsdom
//
// WO-3302 round 6 audit: a control in the Window header (the Tool library's library choice) is
// used, not dragged: pressing it never starts a window move, while the bare header still moves it.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Window } from '../../components/kit'

afterEach(cleanup)
const noop = () => {}
const offset = () => (screen.getByTestId('w') as HTMLElement).style.getPropertyValue('--kit-x')

describe('WO-3302 kit: Window header controls', () => {
  it('does not move the window when a header select is pressed and dragged', () => {
    render(
      <Window open testId="w" title="Lib" closeLabel="Close" onClose={noop} headerExtra={<select aria-label="Library"><option>a</option></select>}>
        <p>b</p>
      </Window>,
    )
    const select = screen.getByRole('combobox', { name: 'Library' })
    fireEvent.pointerDown(select, { button: 0, clientX: 100, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(screen.getByTestId('w-handle'), { clientX: 160, clientY: 10, pointerId: 1 })
    expect(offset(), 'pressing the select is not a drag').toBe('0px')
    fireEvent.pointerUp(screen.getByTestId('w-handle'), { pointerId: 1 })
    fireEvent.pointerDown(screen.getByTestId('w-handle'), { button: 0, clientX: 100, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(screen.getByTestId('w-handle'), { clientX: 160, clientY: 10, pointerId: 1 })
    expect(offset(), 'the bare header still moves the window').toBe('60px')
  })
})
