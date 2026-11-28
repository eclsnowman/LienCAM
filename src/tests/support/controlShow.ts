import { fireEvent, screen } from '@testing-library/react'

// Owner 2026-11-09: preview layers, including intended stock, use Show.
export function controlShowInput(id: string): HTMLInputElement {
  const card = screen.getByTestId('control-preview-show')
  if (card.getAttribute('data-open') !== 'true') {
    fireEvent.click(card.querySelector('.kit-showcard-header')!)
  }
  const input = card.querySelector<HTMLInputElement>(`[data-row="${id}"] input`)
  if (!input) throw new Error(`Control Show has no ${id} input`)
  return input
}
