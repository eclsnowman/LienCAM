const NativeUiChangeEvent = typeof window === 'undefined' ? null : window.Event
import { fireEvent, screen } from '@testing-library/react'

/** The New UI uses tabs when space allows and a native selector in the compact machine bar. */
export function chooseControlView(view: string): void {
  const tab = screen.queryByTestId(`control-view-${view}`)
  if (tab) fireEvent.click(tab)
  else {
    const select = screen.getByTestId('control-view-select').querySelector('select')!
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!.call(select, view)
    fireEvent(select, new NativeUiChangeEvent!('change', { bubbles: true }))
  }
}

/** Open the real compact readouts before exercising their inputs. */
export function revealControlMachine(): void {
  if (screen.queryByTestId('control-machine-collapsed-values') && screen.queryByTestId('control-machine-toggle')) fireEvent.click(screen.getByTestId('control-machine-toggle'))
}
export function revealControlConsole(): void {
  if (!screen.queryByTestId('control-mdi-input') && screen.queryByTestId('control-console-toggle')) fireEvent.click(screen.getByTestId('control-console-toggle'))
}

/** A functional fixture explicitly opens a compact readout before using its detail control. */
export function controlDetail(id: string): HTMLElement {
  if (id === 'control-mdi-input') revealControlConsole()
  else revealControlMachine()
  return screen.getByTestId(id)
}

export function revealControlOffsets(): void {
  if (screen.queryByTestId('control-offsets-folded-values')) fireEvent.click(screen.getByTestId('control-offsets-fold'))
}
