// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ModelViewCube, ModelViewToolbar } from '../../ui2/model/viewFurniture'
import { useCamStore } from '../../store'

const initialGrid = useCamStore.getState().viewer.showGrid
afterEach(() => {
  cleanup()
  if (useCamStore.getState().viewer.showGrid !== initialGrid) useCamStore.getState().toggleViewerFlag('showGrid')
})

it('puts the floor toggle in the centre view group and keeps the cube menu shortcut in sync', () => {
  render(<div data-ui2="" className="ui2-overlays"><ModelViewCube /><ModelViewToolbar /></div>)
  const toolbar = screen.getByTestId('ui2-model-viewtoolbar')
  const floor = within(toolbar).getByRole('button', { name: 'Floor grid' })
  expect(screen.queryByTestId('ui2-model-viewcube-floor')).toBeNull()
  expect(floor.getAttribute('aria-pressed')).toBe(String(initialGrid))
  fireEvent.click(floor)
  expect(useCamStore.getState().viewer.showGrid).toBe(!initialGrid)
  expect(floor.getAttribute('aria-pressed')).toBe(String(!initialGrid))
  fireEvent.contextMenu(screen.getByTestId('ui2-model-viewcube'))
  fireEvent.click(within(screen.getByTestId('kit-viewcube-menu')).getByText('Floor grid'))
  expect(useCamStore.getState().viewer.showGrid).toBe(initialGrid)
  expect(floor.getAttribute('aria-pressed')).toBe(String(initialGrid))
})
