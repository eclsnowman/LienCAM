// @vitest-environment jsdom
// Beta QA 11-27 (new-user walk): in Add a machine, the pointer rested on the library row after a
// preset was picked and the root tooltip repeated that row's own words below it, hiding the new
// machine's row. A page-list row that shows its whole name has no tip; one cut short still does.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { Window } from '../../components/kit'
import { rootTipTarget } from '../../components/kit/surfaces/tooltipTargets'

afterEach(cleanup)

function nav(name: string) {
  const { getByTestId } = render(
    <Window open title="Machine" onClose={() => {}} closeLabel="Close" size="full" navTitle="Machine"
      nav={[{ id: 'a', testId: 'row-a', label: name, meta: 'active', group: 'Library' }, { id: 'b', testId: 'row-b', label: 'Shapeoko 5 Pro / 4 Standard', group: 'Library' }]}
      activeNav="a" onNav={() => {}}>body</Window>,
  )
  return getByTestId('row-a')
}

describe('a page-list row repeats no tip of its own words', () => {
  it('whole name showing: no root tooltip', () => {
    const row = nav('Sample hobby router (GRBL)')
    fireEvent.pointerEnter(row)
    expect(row.hasAttribute('data-tooltip')).toBe(false)
    expect(rootTipTarget(row)).toBeNull()
  })
  it('name cut short: the tooltip gives it in full', () => {
    const row = nav('A very long machine name that will not fit the list')
    Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 300 })
    Object.defineProperty(row, 'clientWidth', { configurable: true, value: 200 })
    fireEvent.pointerEnter(row)
    expect(rootTipTarget(row)?.name).toContain('A very long machine name')
  })
})
