// @vitest-environment jsdom
import { useRef } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Button } from '../../components/kit'
import { TOOLTIP_DELAY_MS, useTooltipDelegate } from '../../components/kit/surfaces/tooltip'
import { RibbonDropMenu, useDropMenu } from '../../ui2/ribbon-menu/RibbonDropMenu'

afterEach(() => { cleanup(); vi.useRealTimers() })

it('a shared toolbar drop-down restores focus without leaving a tooltip after a pick', () => {
  vi.useFakeTimers()
  const choose = vi.fn()
  function Toolbar() {
    const anchor = useRef<HTMLSpanElement>(null)
    const drop = useDropMenu()
    const tooltip = useTooltipDelegate()
    return <div data-ui2="" {...tooltip.props}>
      <span ref={anchor} {...drop.wrapProps}>
        <Button kind="momentary" label="Rectangle" testId="rectangle" onPress={() => {}} />
        <Button kind="momentary" label="More rectangles" testId="more" onPress={() => drop.toggle(anchor.current)} />
      </span>
      {drop.anchor && <RibbonDropMenu anchor={drop.anchor} label="Rectangle" testId="rectangles"
        items={[{ id: 'center', label: 'Center Rect', hint: 'Draw a rectangle from its center', run: choose }]}
        onClose={drop.close} />}
      <div data-testid="canvas" />
      {tooltip.tip}
    </div>
  }
  const view = render(<Toolbar />)
  const rectangle = view.getByTestId('rectangle')
  const more = view.getByTestId('more')
  fireEvent.mouseEnter(rectangle)
  act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
  expect(view.getByRole('tooltip').textContent).toBe('Rectangle')
  fireEvent.mouseLeave(rectangle)
  fireEvent.pointerDown(more)
  fireEvent.mouseDown(more)
  act(() => more.focus())
  fireEvent.click(more)
  const item = view.getByRole('menuitem', { name: 'Center Rect' })
  fireEvent.mouseEnter(item)
  act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
  expect(view.getByRole('tooltip').textContent).toBe('Draw a rectangle from its center')
  fireEvent.mouseDown(item)
  act(() => item.focus())
  fireEvent.click(item)
  expect(choose).toHaveBeenCalledOnce()
  expect(view.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(rectangle)
  expect(view.queryByRole('tooltip')).toBeNull()
  fireEvent.mouseMove(view.getByTestId('canvas'))
  act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
  expect(view.queryByRole('tooltip')).toBeNull()
})
