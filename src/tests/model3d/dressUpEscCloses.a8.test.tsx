// @vitest-environment jsdom
//
// Part editor audit A8 (11-03): the prompt bar shows an Esc key cap for Fillet and Chamfer, but Esc
// closed them only with focus in the value field. With focus anywhere else (the view, the ribbon
// button just pressed) nothing happened. Shell's palette already closed on Esc from anywhere.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'

afterEach(cleanup)

async function box(): Promise<void> {
  const runtime = createFakeSceneRuntime()
  render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={() => runtime} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })
  await mintRectangleSketch({ width: '40', height: '20', offset: '10' })
  await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
  fireEvent.click(screen.getByTestId('workbench-extrude'))
  const input = screen.getByTestId('extrude-distance').querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: '20' } }); fireEvent.blur(input)
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(window.__solidsWorkbenchHooks?.getBodyHandle('F1')).not.toBeUndefined(), { timeout: 20_000 })
}

const disabled = (id: string) => (screen.getByTestId(id) as HTMLButtonElement).disabled

describe('Esc closes Fillet and Chamfer from anywhere (audit A8)', () => {
  for (const [tool, field] of [['fillet', 'fillet-radius'], ['chamfer', 'chamfer-distance']] as const) {
    it(`${tool}: Esc with focus on the ribbon button closes it and frees the other tools`, async () => {
      await box()
      const button = screen.getByTestId(`workbench-${tool}`)
      fireEvent.click(button)
      expect(screen.getByTestId(field)).toBeTruthy()
      expect(disabled('workbench-hole')).toBe(true)
      button.focus()
      fireEvent.keyDown(button, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByTestId(field)).toBeNull())
      expect(disabled('workbench-hole')).toBe(false)
    }, 60_000)
  }

  it('control: Esc while typing in the value field still closes it once (its own handler)', async () => {
    await box()
    fireEvent.click(screen.getByTestId('workbench-fillet'))
    fireEvent.keyDown(screen.getByTestId('fillet-radius').querySelector('input') as HTMLInputElement, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('fillet-radius')).toBeNull())
    expect(disabled('workbench-hole')).toBe(false)
  }, 60_000)
})
