// @vitest-environment jsdom
//
// A field warning's words never run past the card or the screen: they slide back inside, flip above
// the field when there is no room below, scale with the interface zoom, and are fitted when the
// warning appears while the field is already focused (the chamfer Tip offset case).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { TextField } from '../../components/kit'
import { fitWarningTip } from '../../components/kit/inputs/warning'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const box = (left: number, top: number, right: number, bottom: number) =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect

function scene(rects: { card: DOMRect; field: DOMRect; tip: DOMRect }, zoom?: number) {
  document.body.innerHTML = '<div class="kit-card"><span class="kit-field"><span class="kit-warning-tip">words</span></span></div>'
  const card = document.querySelector('.kit-card') as HTMLElement
  const field = document.querySelector('.kit-field') as HTMLElement
  const tip = document.querySelector('.kit-warning-tip') as HTMLElement
  card.getBoundingClientRect = () => rects.card
  field.getBoundingClientRect = () => rects.field
  tip.getBoundingClientRect = () => rects.tip
  if (zoom !== undefined) Object.defineProperty(tip, 'currentCSSZoom', { value: zoom })
  return { field, tip }
}

describe('field warning text placement', () => {
  it('slides a tip that runs past the card back inside it, and limits its width to the card', () => {
    vi.stubGlobal('innerWidth', 1680); vi.stubGlobal('innerHeight', 979)
    const { field, tip } = scene({ card: box(1356, 144, 1672, 523), field: box(1510, 350, 1660, 376), tip: box(1510, 378, 1810, 421) })
    fitWarningTip(tip, field)
    expect(tip.style.getPropertyValue('--tip-dx')).toBe('-142px') // right edge 1810 -> card right 1672 less a 4 px margin
    expect(tip.style.getPropertyValue('--tip-max')).toBe('308px')
    expect(tip.hasAttribute('data-tip-flip')).toBe(false)
  })

  it('reads the offsets in the tip\'s own pixels under interface zoom', () => {
    vi.stubGlobal('innerWidth', 3840); vi.stubGlobal('innerHeight', 2160)
    const { field, tip } = scene({ card: box(3288, 215, 3828, 780), field: box(3500, 540, 3820, 570), tip: box(3508, 565, 3958, 628) }, 1.5)
    fitWarningTip(tip, field)
    expect(tip.style.getPropertyValue('--tip-dx')).toBe(`${(3828 - 4 - 3958) / 1.5}px`)
  })

  it('flips above the field when there is no room below on the screen', () => {
    vi.stubGlobal('innerWidth', 1680); vi.stubGlobal('innerHeight', 979)
    const { field, tip } = scene({ card: box(1356, 500, 1672, 975), field: box(1400, 930, 1600, 956), tip: box(1400, 958, 1600, 1000) })
    fitWarningTip(tip, field)
    expect(tip.hasAttribute('data-tip-flip')).toBe(true)
  })

  it('fits a warning that appears while its field is already focused', () => {
    vi.stubGlobal('innerWidth', 1680); vi.stubGlobal('innerHeight', 979)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.classList.contains('kit-warning-tip')) return box(1510, 378, 1810, 421)
      if (this.classList.contains('kit-card')) return box(1356, 144, 1672, 523)
      return box(1510, 350, 1660, 376)
    })
    const view = render(<div className="kit-card"><TextField value="a" onChange={() => {}} ariaLabel="x" /></div>)
    view.container.querySelector('input')?.focus()
    view.rerender(<div className="kit-card"><TextField value="a" onChange={() => {}} ariaLabel="x" warning="Kept to 0.20 mm so the bit stays clear of the floor" /></div>)
    const tip = view.container.querySelector('.kit-warning-tip') as HTMLElement
    expect(tip.style.getPropertyValue('--tip-dx')).toBe('-142px')
  })
})
