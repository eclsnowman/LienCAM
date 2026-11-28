// @vitest-environment jsdom
// Owner 2026-10-31 / ADR-0040: Classic's project Stock tree and inline member
// dropdowns were removed. The setup's New UI Stock section owns these edits.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { SetupStockSection } from '../../ui2/setup/SetupStockSection'
import { DERIVED_STOCK_ID } from '../../store/migrateHierarchy'
import { makeStock, makeWcs } from '../post/helpers'

const state = () => useCamStore.getState()
function Stock() {
  const setup = useCamStore(s => s.project.setups.find(x => x.id === 's1')!)
  return <SetupStockSection setup={setup} />
}
function type(id: string, value: string) {
  const input = screen.getByTestId(id).querySelector('input')!
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
beforeEach(() => act(() => {
  state().newProject()
  state().addSetup({ id: 's1', name: 'Setup A', wcs: makeWcs({ stockId: DERIVED_STOCK_ID }), stock: makeStock(), operations: [], notes: '' })
}))
afterEach(cleanup)

describe('New UI setup auto stock', () => {
  // P7-20: the one Sides margin became Left / Right / Front / Back
  it('mounts the current auto stock with every editable margin', () => {
    render(<Stock />)
    for (const axis of ['left', 'right', 'front', 'back', 'top', 'bottom']) expect(screen.getByTestId(`setup-stock-offset-${axis}`).querySelector('input')).toBeTruthy()
    expect(state().project.sceneStock.autoStocks).toHaveLength(1)
  })

  it('commits one side margin to the bound stock, the others keep the Sides margin', () => {
    render(<Stock />)
    const before = state().project.sceneStock.autoStocks!.find(s => s.id === DERIVED_STOCK_ID)!.autoOffsetXY
    type('setup-stock-offset-left', '7')
    const sides = state().project.sceneStock.autoStocks!.find(s => s.id === DERIVED_STOCK_ID)!.autoOffsetSides
    expect(sides).toEqual({ left: 7, right: before, front: before, back: before })
    expect(Number(screen.getByTestId('setup-stock-offset-left').querySelector('input')!.value)).toBe(7)
  })

  it.each([['top', 'autoOffsetZTop'], ['bottom', 'autoOffsetZBottom']] as const)('commits the %s margin to the bound stock', (axis, field) => {
    render(<Stock />)
    type(`setup-stock-offset-${axis}`, '7')
    expect(state().project.sceneStock.autoStocks!.find(s => s.id === DERIVED_STOCK_ID)![field]).toBe(7)
    expect(Number(screen.getByTestId(`setup-stock-offset-${axis}`).querySelector('input')!.value)).toBe(7)
  })

  it('switches Fixed back to Auto through the shipped Stock controls without a hooks crash', () => {
    render(<Stock />)
    fireEvent.click(screen.getByTestId('setup-stock-kind-fixed'))
    expect(screen.queryByTestId('setup-stock-offset-left')).toBeNull()
    expect(screen.getByTestId('setup-stock-size-x')).toBeTruthy()
    fireEvent.click(screen.getByTestId('setup-stock-kind-auto'))
    expect(screen.getByTestId('setup-stock-offset-left')).toBeTruthy()
    const id = state().project.setups[0].wcs.stockId
    expect(state().project.sceneStock.autoStocks!.some(s => s.id === id)).toBe(true)
  })

  it('edits a pre-seeded named auto stock rather than the default one', () => {
    act(() => {
      state().addAutoStock({ id: 'custom', name: 'Seeded Auto', autoOffsetXY: 4, autoOffsetZTop: 2, autoOffsetZBottom: 1 })
      state().updateSetup('s1', { wcs: makeWcs({ stockId: 'custom' }) })
    })
    render(<Stock />)
    const name = screen.getByTestId('setup-stock-name').querySelector('input')!
    expect(name.value).toBe('Seeded Auto')
    type('setup-stock-offset-bottom', '9')
    expect(state().project.sceneStock.autoStocks!.find(s => s.id === 'custom')!.autoOffsetZBottom).toBe(9)
    expect(state().project.sceneStock.autoStocks!.find(s => s.id === DERIVED_STOCK_ID)!.autoOffsetZBottom ?? 0).not.toBe(9)
  })

  it('an unresolved stock binding says there is no stock', () => {
    act(() => state().updateSetup('s1', { wcs: makeWcs({ stockId: 'missing' }) }))
    render(<Stock />)
    expect(screen.getByTestId('setup-card-stock-row').textContent).toBe('No stock')
    expect(screen.queryByTestId('setup-stock-offset-left')).toBeNull()
  })
})
