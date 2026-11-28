// @vitest-environment jsdom
// Speed G7 (#1180): Simulate's frames now finish a moment after the view opens, so the ribbon must
// redraw when the simulation (not the CAM store) changes: Contact was left unavailable until some
// unrelated store change. Cause: RibbonBand subscribeAvailability listened to the store and the
// model runtime only.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

const { createWorkspaceRegistry, WorkspaceRegistryProvider } = await import('../../ui2/registry')
const { Ribbon } = await import('../../ui2/shell/RibbonBand')
const { registration } = await import('../../ui2/simulate/registration')
const { publishSimState } = await import('../../components/simulation/simController')

describe('G7 ribbon follows the simulation', () => {
  afterEach(() => { cleanup(); publishSimState({ idle: true, totalMs: 0 }) })

  it('Contact turns available when the frames finish, with no store change', () => {
    const registry = createWorkspaceRegistry()
    registry.register(registration)
    publishSimState({ idle: true, totalMs: 0 })
    render(<WorkspaceRegistryProvider registry={registry}><Ribbon active="simulate" captions /></WorkspaceRegistryProvider>)
    const contact = () => screen.getByTestId('ui2-ribbon-contact').getAttribute('aria-disabled')
    expect(contact()).toBe('true')
    act(() => { publishSimState({ idle: false, totalMs: 1000 }) })
    expect(contact()).toBe('false')
  })
})
