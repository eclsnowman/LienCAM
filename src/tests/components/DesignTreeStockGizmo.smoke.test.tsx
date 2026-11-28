// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { SetupObjectCard } from '../../ui2/setup/objectCards'
import { stockGizmo } from '../../ui2/setup/stockGizmo'
import { makeWcs, makeStock } from '../post/helpers'

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.getState().addFixedStock({ id: 'fixed', name: 'Block', width: 50, height: 40, depth: 20, position: { x: 0, y: 0, z: 0 } })
    useCamStore.setState(s => ({ project: { ...s.project, activeSetupId: 'setup', setups: [{ id: 'setup', name: 'Setup', notes: '', stock: makeStock(), operations: [], wcs: { ...makeWcs(), stockId: 'fixed' } }] } }))
  })
})
afterEach(() => { cleanup(); stockGizmo.stop(); delete (window as unknown as Record<string, unknown>).__cncViewport })

it('the Setup stock Move button reflects the live gizmo and toggles it off', () => {
  const enterStockGizmoMode = vi.fn(), exitStockGizmoMode = vi.fn()
  ;(window as unknown as Record<string, unknown>).__cncViewport = { enterStockGizmoMode, exitStockGizmoMode } as never
  render(<SetupObjectCard />)
  const move = screen.getByTestId('setup-stock-move')
  expect(move.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(move)
  expect(stockGizmo.active()).toBe('fixed')
  expect(enterStockGizmoMode).toHaveBeenCalledOnce()
  expect(move.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(move)
  expect(stockGizmo.active()).toBeNull()
  expect(exitStockGizmoMode).toHaveBeenCalledOnce()
  expect(move.getAttribute('aria-pressed')).toBe('false')
})

it('locking a stock clears its live gizmo and the button follows the external stop', () => {
  render(<SetupObjectCard />)
  act(() => stockGizmo.start('fixed'))
  expect(screen.getByTestId('setup-stock-move').getAttribute('aria-pressed')).toBe('true')
  act(() => useCamStore.getState().setFixedStockLocked('fixed', true))
  expect(stockGizmo.active()).toBeNull()
  expect(screen.getByTestId('setup-stock-move').getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByTestId('setup-stock-move').getAttribute('aria-disabled')).toBe('true')
})
