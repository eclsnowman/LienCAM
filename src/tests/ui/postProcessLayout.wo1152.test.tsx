// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Project, Setup } from '../../types'
import { makeMachine, makeOp, makeStock, makeTool, makeWcs, stampGenerationCurrent } from '../post/helpers'

const { PostProcessModal } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')

function seedPostOperation(): void {
  const tool = makeTool()
  const operation = makeOp({ toolId: tool.id })
  const setup = { id: 'wo1152-setup', name: 'WO-1152 setup', wcs: makeWcs(), stock: makeStock(), operations: [operation], notes: '' }
  act(() => {
    const current = useCamStore.getState() as unknown as { project: Record<string, unknown> }
    const project = { ...current.project, name: 'WO-1152 layout', machine: makeMachine(), setups: [setup], activeSetupId: setup.id }
    stampGenerationCurrent({ ...project, toolLibrary: [tool] } as unknown as Project, setup as unknown as Setup, operation, tool)
    useCamStore.setState({ project, toolLibrary: [tool] } as never)
    useCamStore.getState().openModal('post-process')
  })
}

beforeEach(seedPostOperation)
afterEach(() => {
  cleanup()
  act(() => useCamStore.getState().closeModal())
})

describe('WO-1152 Post Process split layout controls', () => {
  // Rule 7 repin (11-05 kit move): export units are the kit Segmented (one choice, spec 6.5): radio-role
  // segments that say their state in aria-checked, no longer native radio inputs.
  it('uses a radio choice for export units and updates the output code', () => {
    render(<PostProcessModal />)
    fireEvent.click(screen.getByTestId('disclosure-output-format').querySelector('button')!)

    const metric = screen.getByTestId('post-export-units-mm')
    const imperial = screen.getByTestId('post-export-units-inch')
    expect(metric.getAttribute('aria-checked')).toBe('true')
    expect(imperial.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(imperial)
    expect(metric.getAttribute('aria-checked')).toBe('false')
    expect(imperial.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('G20')).toBeTruthy()
  })
})
