import { flushSync } from 'react-dom'
import { fireEvent, screen, within } from '@testing-library/react'

/** Reveal the New UI card's folded details before exercising an advanced setup field. */
export function revealSetupDetails(): void {
  for (let pass = 0; pass < 3; pass++) {
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-testid="setup-form-card"] .kit-section-header[aria-expanded="false"]')) flushSync(() => fireEvent.click(button))
  }
}

/** Kit fields own a wrapper test id; events and value assertions belong to their native control. */
export function setupControl(id: string): HTMLElement {
  revealSetupDetails()
  if (id === 'setup-name' && !screen.queryByTestId(id)) {
    const card = screen.getByTestId('setup-work-origin-card')
    flushSync(() => fireEvent.click(within(card).getByRole('button', { name: 'More' })))
    flushSync(() => fireEvent.click(screen.getByTestId('setup-rename')))
  }
  const field = screen.getByTestId(id)
  return field.matches('input, select, textarea') ? field : field.querySelector<HTMLElement>('input, select, textarea') ?? field
}
export function boreEnd(end: 'top' | 'bottom'): HTMLElement {
  return within(screen.getByTestId('setup-bore-end-toggle')).getByRole('radio', { name: end === 'top' ? 'Top' : 'Bottom' })
}
