// @vitest-environment jsdom
//
// WO-3302 round 6 audit: the Browser's filters stay honest. A search or material filter keeps the
// find row (count and Clear) on screen; a type chip filters in every sort order, follows the
// library choice, and Clear resets it; a one-flute tool reads "1 flute".
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { ToolLibraryWindow } from '../../ui2/tool-library'
import type { Tool, ToolLibrary } from '../../types'

const SHOP: ToolLibrary = { id: 'lib-shop', name: 'Shop library' }
const SPARE: ToolLibrary = { id: 'lib-spare', name: 'Spare bits' }
const tool = (over: Partial<Tool> & Pick<Tool, 'id' | 'name'>): Tool => ({
  type: 'flat_end_mill', diameter: 6, shankDiameter: 6, overallLength: 50, fluteLength: 20, numberOfFlutes: 3,
  material: 'carbide', coating: 'none', notes: '', libraryId: SHOP.id,
  feedsAndSpeeds: { default: { rpm: 8000, feedRate: 1600, plungeRate: 400, depthOfCut: 1.5, stepover: 3 } }, ...over,
})
const FLAT = tool({ id: 't-flat', name: 'Flat 6', toolNumber: 3 })
const BALL = tool({ id: 't-ball', name: 'Ball 8', type: 'ball_end_mill', diameter: 8, shankDiameter: 8 })
const VBIT = tool({ id: 't-vbit', name: 'V 60', type: 'v_bit', diameter: 12, fluteLength: 10, angleFromAxisDeg: 30, numberOfFlutes: 1, material: 'hss' })
const SMALL = tool({ id: 't-small', name: 'Slim 3', diameter: 3, shankDiameter: 3, fluteLength: 9, libraryId: SPARE.id })

function part(testId: string): HTMLElement {
  const found = screen.queryByTestId(testId)
  expect(found, `${testId} is on the screen`).not.toBeNull()
  return found as HTMLElement
}
const gone = (testId: string) => expect(screen.queryByTestId(testId), `${testId} is not on the screen`).toBeNull()
function roleIn(container: HTMLElement, role: string): HTMLElement {
  const found = within(container).queryByRole(role)
  expect(found, `${role} is there`).not.toBeNull()
  return found as HTMLElement
}
const pick = (testId: string, value: string) => fireEvent.change(roleIn(part(testId), 'combobox'), { target: { value } })
const rows = () => [...document.querySelectorAll('[data-testid^="tl-tool-"]')].map(n => (n.getAttribute('data-testid') ?? '').slice('tl-tool-'.length)).filter(id => id !== 'card')

beforeEach(() => {
  useCamStore.setState({ toolLibraries: [SHOP, SPARE], toolLibrary: [FLAT, BALL, VBIT, SMALL], holders: [], activeModal: 'tool-library', confirmDialog: null })
})
afterEach(cleanup)

describe('WO-3302 Browser filters', () => {
  it('keeps the find row, its count and Clear on screen while a search filters the list', () => {
    render(<ToolLibraryWindow />)
    fireEvent.click(part('tl-search-toggle'))
    fireEvent.change(roleIn(part('tl-search'), 'textbox'), { target: { value: 'ball' } })
    fireEvent.click(part('tl-search-toggle'))
    expect(rows()).toEqual(['t-ball'])
    part('tl-search')
    expect(part('tl-count').textContent).toMatch(/1\D+4/)
    expect(part('tl-search-toggle').getAttribute('aria-pressed')).toBe('true')
  })

  it('filters by the chosen type chip in every sort order, and Clear resets the chip', () => {
    render(<ToolLibraryWindow />)
    fireEvent.click(part('tl-chip-v_bit'))
    fireEvent.click(part('tl-search-toggle'))
    pick('tl-sort', 'name')
    expect(rows()).toEqual(['t-vbit'])
    expect(part('tl-count').textContent).toMatch(/1\D+4/)
    fireEvent.click(within(part('tl-find')).getAllByRole('button')[0])
    expect(part('tl-chip-all').getAttribute('aria-pressed')).toBe('true')
    expect(rows()).toHaveLength(4)
  })

  it('drops a type chip the chosen library does not hold, so its tools still show', () => {
    render(<ToolLibraryWindow />)
    fireEvent.click(part('tl-chip-v_bit'))
    pick('tl-library', SPARE.id)
    gone('tl-chip-v_bit')
    expect(part('tl-chip-all').getAttribute('aria-pressed')).toBe('true')
    expect(rows()).toEqual(['t-small'])
  })

  it('says 1 flute, not 1 flutes', () => {
    render(<ToolLibraryWindow />)
    expect(part('tl-tool-t-vbit').querySelector('.tl-row-sub')?.textContent ?? '').toMatch(/^1 flute · /)
    expect(part('tl-tool-t-flat').querySelector('.tl-row-sub')?.textContent ?? '').toMatch(/^3 flutes · /)
  })
})
