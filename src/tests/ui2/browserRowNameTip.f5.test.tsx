// @vitest-environment jsdom
// Layout sweep 11-04 F5: a browser row whose name is cut short (it ellipsizes; F1 made the Toolpath
// list do that rather than clip the tool) shows the full name in the root tooltip. A name that fits
// has none (the tooltip would only repeat it). Fails on the base: the name span had no tooltip at all.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { BrowserRow } from '../../components/kit'
import { rootTipTarget } from '../../components/kit/surfaces/tooltipTargets'

afterEach(cleanup)

const NAME = 'Plate - modeled 0.25mm shaft mouth bevel'
function rowWith(scrollWidth: number, clientWidth: number) {
  const { getByTestId } = render(<BrowserRow depth={1} name={NAME} meta="T7 Ø6" testId="row" />)
  const name = getByTestId('row').querySelector<HTMLElement>('.kit-browserrow-name')!
  Object.defineProperty(name, 'scrollWidth', { configurable: true, value: scrollWidth })
  Object.defineProperty(name, 'clientWidth', { configurable: true, value: clientWidth })
  return name
}

describe('F5 a truncated browser row name shows in full on hover', () => {
  it('cut short: the pointer coming in gives the name its full text as the root tooltip', () => {
    const name = rowWith(260, 146)
    fireEvent.pointerEnter(name)
    expect(name.getAttribute('data-tooltip')).toBe(NAME)
    expect(rootTipTarget(name)).toEqual({ el: name, name: NAME })
  })
  it('fits: no tooltip, and one set while it was cut short goes when it fits again', () => {
    const name = rowWith(260, 146)
    fireEvent.pointerEnter(name)
    Object.defineProperty(name, 'clientWidth', { configurable: true, value: 300 })
    fireEvent.pointerEnter(name)
    expect(name.hasAttribute('data-tooltip')).toBe(false)
    expect(rootTipTarget(name)).toBeNull()
  })
})
