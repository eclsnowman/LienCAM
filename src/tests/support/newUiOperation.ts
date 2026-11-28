import { schemaFor } from '../../lib/opschema/schemas'
import { resolveMessage } from '../../notices'
import { fireEvent, screen } from '@testing-library/react'
import { openSectionWith } from './oneOpenSection'

/** Exercise the production schema field, including advanced sections and segmented choices. */
export function editOperationField(type: string, path: string, value: string | number | boolean | null): void {
  revealOperationDetails()
  // #1288: the card opens one section at a time; open the one that holds this field
  openSectionWith('opschema-' + path)
  const field = screen.getByTestId('opschema-' + path)
  const input = field.matches('input, select') ? field : field.querySelector('input, select')
  if (input instanceof HTMLInputElement && input.type === 'checkbox') {
    if (input.checked !== value) fireEvent.click(input)
    return
  }
  if (input) {
    fireEvent.change(input, { target: { value: value === null ? '' : String(value) } })
    fireEvent.blur(input)
    return
  }
  const toggle = field.matches('[role="checkbox"]') ? field : field.querySelector('[role="checkbox"]')
  if (toggle) { if ((toggle.getAttribute('aria-checked') === 'true') !== value) fireEvent.click(toggle); return }
  const choice = schemaFor(type)?.params.find(p => p.key === path)?.choices?.find(c => c.value === value)
  const option = choice ? [...field.querySelectorAll('[role="radio"]')].find(el => el.textContent === resolveMessage(choice.labelKey)) : undefined
  if (!option) throw new Error('No option for ' + path + ': ' + String(value))
  fireEvent.click(option)
}

/** Open the production card sections before asserting advanced fields. */
export function revealOperationDetails(): void {
  for (let pass = 0; pass < 3; pass++) {
    for (const button of document.querySelectorAll('.kit-section-header[aria-expanded="false"]')) fireEvent.click(button)
  }
}
