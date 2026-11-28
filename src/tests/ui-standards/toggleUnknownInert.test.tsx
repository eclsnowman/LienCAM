// @vitest-environment jsdom
// Architect rulings 11-05 (#552). (1) A machine pin whose polarity nobody stated shows the kit dash,
// never a tick and never an empty box that claims "not inverted" (WO-995); one click states it.
// (2) An unavailable kit Toggle is inert: a click, Space or Enter leave the box and its record as they
// were (spec 7: it keeps focus and says why). The kit used to preventDefault the click, which on a
// controlled checkbox left the box drawn flipped; the controlled value now holds it.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement as h } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Toggle } from '../../components/kit'
import { PinField } from '../../components/machine/definition/DefinitionFields'
import { expectInertToggle } from '../helpers/unavailableToggle'

afterEach(cleanup)

describe('machine Toggles: unknown is never checked, unavailable is inert', () => {
  it('a pin with an unstated polarity shows the dash, unchecked; one click states it inverted', () => {
    const onChange = vi.fn()
    render(h(PinField, { label: 'E-stop', name: 'E-stop', testId: 'pin', value: { port: 1, pin: 10, negate: null }, onChange }))
    const negate = screen.getByRole('checkbox', { name: /E-stop/ }) as HTMLInputElement
    expect(negate.checked).toBe(false)
    expect(negate.indeterminate).toBe(true)
    fireEvent.click(negate)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ negate: true }))
  })

  it('an unavailable Toggle, off or on, stays as drawn and calls nothing; its reason is the kit hover', () => {
    for (const on of [false, true]) {
      const onChange = vi.fn()
      render(h(Toggle, { on, label: '', ariaLabel: 'box', inputTestId: 't', onChange,
        availability: { ready: false, reason: 'probing-screens:toolsProbePanel2' } }))
      expect(expectInertToggle(screen.getByTestId('t') as HTMLInputElement, () => onChange.mock.calls.length))
        .toBe('A probe is running - wait for it to finish.')
      expect((screen.getByTestId('t') as HTMLInputElement).checked).toBe(on)
      cleanup()
    }
  })

  it('a pin whose polarity another box holds is inert and names that box', () => {
    const onChange = vi.fn()
    render(h(PinField, { label: 'Probe', name: 'Probe', testId: 'pin', value: { port: 0, pin: 0, negate: false }, onChange, polarityBox: 'IOsetupsettings.Probepin2negate' }))
    const negate = screen.getByRole('checkbox', { name: /Probe/ }) as HTMLInputElement
    expect(expectInertToggle(negate, () => onChange.mock.calls.length)).toContain('IOsetupsettings.Probepin2negate')
  })
})
