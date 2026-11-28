// Architect ruling 11-05 (#552, option b): a kit Toggle that cannot change now is unavailable, not
// natively disabled (spec 7: it keeps focus and says why in the kit's own hover). This proves the
// unavailable box is inert: aria-disabled, and a click, Space and Enter all leave it as it was.
// `same` re-reads whatever must not move (the store record, the controller calls) and is asserted
// equal before and after.
import { act, fireEvent } from '@testing-library/react'
import { expect } from 'vitest'

export function expectInertToggle<T>(box: HTMLInputElement, same: () => T): string {
  expect(box.getAttribute('aria-disabled')).toBe('true')
  const checked = box.checked
  const before = same()
  act(() => {
    fireEvent.click(box)
    for (const key of [' ', 'Enter']) { fireEvent.keyDown(box, { key }); fireEvent.keyUp(box, { key }) }
  })
  expect(box.checked).toBe(checked)
  expect(same()).toEqual(before)
  if (typeof before === 'object' && before !== null) expect(same()).toBe(before)
  // the reason the kit shows on hover and focus (aria-describedby -> the kit reason)
  const ids = (box.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
  return ids.map(id => box.ownerDocument.getElementById(id)?.textContent ?? '').join(' ')
}
