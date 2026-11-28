// @vitest-environment jsdom
// V4-HDRI-PREP: under Look, while Rendered is on, the Show card lists Light (Default, Studio, Shop,
// Sunset, Outdoor) and Exposure (stops). Neither shows for the other looks.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createWorkspaceRegistry, WorkspaceRegistryProvider } from '../../ui2/registry'
import { shellRegistration } from '../../ui2/registry/builtin'
import { registration as viewRegistration } from '../../ui2/view/registration'
import { WorkspaceShowCard } from '../../ui2/shell/ShowCardHost'
import { getRenderedPreferences, setRenderedEnabled, setRenderedEnvironment, setRenderedExposure } from '../../lib/viewport/renderedPreferences'

afterEach(() => { cleanup(); setRenderedEnabled(false); setRenderedEnvironment('default'); setRenderedExposure(0) })

function card() {
  const registry = createWorkspaceRegistry()
  registry.register(shellRegistration)
  registry.register(viewRegistration)
  render(<WorkspaceRegistryProvider registry={registry}>
    <WorkspaceShowCard workspace="setup" defaultOpen look={{ value: 'shaded', onChange: () => {} }} />
  </WorkspaceRegistryProvider>)
  return screen.getByTestId('ui2-showcard')
}

describe('V4 Rendered light and exposure in the Show card', () => {
  it('shows Light and Exposure only while Rendered is the look', () => {
    const el = card()
    expect(within(el).queryByTestId('show-rendered-light')).toBeNull()
    fireEvent.click(within(el).getByRole('radio', { name: 'Rendered' }))
    const rows = within(el).getByTestId('show-rendered-light')
    const light = within(rows).getByLabelText('Light') as HTMLSelectElement
    expect([...light.options].map(o => o.textContent)).toEqual(['Default', 'Studio', 'Shop', 'Sunset', 'Outdoor'])
    expect(light.value).toBe('default')
    expect(within(rows).getByTestId('show-exposure-value').textContent).toBe('0.0')
    fireEvent.click(within(el).getByRole('radio', { name: 'Shaded' }))
    expect(within(el).queryByTestId('show-rendered-light')).toBeNull()
  })

  it('picking a light and moving Exposure sets the shared Rendered preferences', () => {
    const el = card()
    fireEvent.click(within(el).getByRole('radio', { name: 'Rendered' }))
    fireEvent.change(within(el).getByLabelText('Light'), { target: { value: 'sunset' } })
    expect(getRenderedPreferences().environment).toBe('sunset')
    fireEvent.change(within(el).getByLabelText('Exposure'), { target: { value: '0.5' } })
    expect(getRenderedPreferences().exposure).toBe(0.5)
    expect(within(el).getByTestId('show-exposure-value').textContent).toBe('+0.5')
    fireEvent.change(within(el).getByLabelText('Exposure'), { target: { value: '-1.2' } })
    expect(within(el).getByTestId('show-exposure-value').textContent).toBe('−1.2')
    // leaving Rendered keeps the choice for the next time it is picked
    fireEvent.click(within(el).getByRole('radio', { name: 'Shaded' }))
    expect(getRenderedPreferences()).toMatchObject({ enabled: false, environment: 'sunset', exposure: -1.2 })
  })
})
