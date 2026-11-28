// @vitest-environment jsdom
// Setup surface audit (spec 6.9): right-clicking a tree row opened its menu, then the row's tooltip
// came back over the menu (the pointer was still on the row). A pressed control now keeps its
// tooltip closed until the pointer leaves it; coming back opens it as before.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useTooltipDelegate, TOOLTIP_DELAY_MS } from '../../components/kit/surfaces/tooltip'

afterEach(cleanup)

function Root({ menu = false }: { menu?: boolean }) {
  const { props, tip } = useTooltipDelegate()
  return (
    <div {...props} data-testid="root">
      <div data-tooltip="Setup 1" data-testid="row"><span data-testid="name">Setup 1</span></div>
      <div data-testid="elsewhere">elsewhere</div>
      {menu && <div role="menu" data-testid="menu"><button type="button">Hide</button></div>}
      {tip}
    </div>
  )
}

const wait = (ms: number) => act(() => new Promise(r => setTimeout(r, ms)))
const tipText = () => document.querySelector('.kit-tooltip')?.textContent ?? null

describe('a tooltip never comes back over the menu its press opened', () => {
  it('hover shows it; a right-click closes it and it stays closed while the pointer is on the row', async () => {
    const view = render(<Root />)
    fireEvent.mouseOver(view.getByTestId('name'))
    await wait(TOOLTIP_DELAY_MS + 50)
    expect(tipText()).toBe('Setup 1')
    fireEvent.mouseDown(view.getByTestId('name'), { button: 2 })
    expect(tipText()).toBeNull()
    // the pointer moves within the row while the menu is open: before the fix the tip came back
    fireEvent.mouseOver(view.getByTestId('row'))
    fireEvent.mouseOver(view.getByTestId('name'))
    await wait(TOOLTIP_DELAY_MS + 50)
    expect(tipText()).toBeNull()
    // leaving and coming back opens it again
    fireEvent.mouseOut(view.getByTestId('name'), { relatedTarget: view.getByTestId('elsewhere') })
    fireEvent.mouseOver(view.getByTestId('name'))
    await wait(TOOLTIP_DELAY_MS + 50)
    expect(tipText()).toBe('Setup 1')
  })
  it('no row tooltip opens while a menu is open, even after the pointer left and came back', async () => {
    const view = render(<Root menu />)
    fireEvent.mouseOver(view.getByTestId('name'))
    await wait(TOOLTIP_DELAY_MS + 50)
    expect(tipText()).toBeNull()
    // the menu hands the focus back to its row and takes it again (seen in the real app)
    fireEvent.focusIn(view.getByTestId('row'))
    expect(tipText()).toBeNull()
    view.rerender(<Root />)
    fireEvent.mouseOut(view.getByTestId('name'), { relatedTarget: view.getByTestId('elsewhere') })
    fireEvent.mouseOver(view.getByTestId('name'))
    await wait(TOOLTIP_DELAY_MS + 50)
    expect(tipText()).toBe('Setup 1')
  })
})
