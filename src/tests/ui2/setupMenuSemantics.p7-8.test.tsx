// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { OperationsSection } from '../../ui2/toolpath/OperationsSection'
import { browserFrame } from '../../ui2/browser/frameState'
import { makeStock, makeWcs } from '../post/helpers'

afterEach(() => { cleanup(); browserFrame.reset() })

it('the focusable setup row announces the context menu that offers Duplicate', () => {
  browserFrame.reset()
  useCamStore.setState(s => ({ project: { ...s.project, id: 'setup-menu-p7-8',
    beds: undefined, geometry: [], stocks: [], activeSetupId: 'setup-menu', activeOperationId: null,
    setups: [{ id: 'setup-menu', name: 'Setup', notes: '', wcs: makeWcs(), stock: makeStock(), operations: [] }],
  } }))
  render(<OperationsSection />)
  const row = screen.getByTestId('ui2-setup-setup-menu')
  expect(row.getAttribute('role')).toBe('treeitem')
  expect(row.getAttribute('aria-haspopup')).toBe('menu')
  expect(row.parentElement!.hasAttribute('aria-haspopup')).toBe(false)
})
