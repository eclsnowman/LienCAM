// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { enumerateFloating } from './support/overlayRuntimeCensus'
import { SANCTIONED_AUTHORING } from './support/overlayAuthoringLint'

vi.mock('react/jsx-dev-runtime', async importOriginal => {
  const actual = await importOriginal<typeof import('react/jsx-dev-runtime')>()
  const { typedMock } = await import('../support/typedMock')
  const { wrapJsxDev } = await import('./support/overlayRuntimeCensus')
  return typedMock<typeof import('react/jsx-dev-runtime')>({ ...actual, jsxDEV: wrapJsxDev(actual.jsxDEV as unknown as (...args: unknown[]) => unknown) as typeof actual.jsxDEV })
})
const { GroupedSelect } = await import('../../components/kit/inputs/GroupedSelect')

it('sanctions and enumerates the real open grouped material menu', () => {
  const style = document.createElement('style')
  style.textContent = readFileSync('src/components/kit/inputs/kit-inputs.css', 'utf8')
  document.head.appendChild(style)
  try {
    render(<div data-ui2><GroupedSelect ariaLabel="Material" value="a" options={[{ value: 'a', label: 'A', group: 'Metal' }]} onChange={() => {}} /></div>)
    fireEvent.click(screen.getByRole('combobox', { name: 'Material' }))
    const surfaces = enumerateFloating(document).filter(s => s.classes.includes('kit-gselect-list'))
    expect(surfaces).toHaveLength(1)
    expect(surfaces[0].ownerComponent).toBe('GroupedSelect')
    expect(surfaces[0].ownerFile).toBe('components/kit/inputs/GroupedSelect.tsx')
    expect(SANCTIONED_AUTHORING.some(s => s.authorsOutOfFlow && s.key.startsWith('components/kit/inputs/GroupedSelect.tsx:GroupedSelect > createPortal('))).toBe(true)
  } finally { cleanup(); style.remove() }
})
