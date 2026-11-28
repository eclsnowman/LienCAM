// @vitest-environment jsdom
//
// Part editor audit A1/A2 (11-03): open Fillet, then open Extrude from the ribbon. The Fillet edge
// pick stayed armed under Extrude, so after Extrude closed every dress-up tool (Hole, Fillet,
// Chamfer, Shell, Draft) stayed disabled with no word why, and the footer kept "Fillet: select
// edges in the viewport." A tool that takes the panel ends the dress-up pick it replaced.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'

afterEach(cleanup)

const disabled = (id: string) => (screen.getByTestId(id) as HTMLButtonElement).disabled

describe('a dress-up pick ends when another tool takes the panel (audit A1/A2)', () => {
  it('Fillet, then Extrude, then Cancel: Hole and Fillet can be used again', async () => {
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
    expect(disabled('workbench-hole')).toBe(false)

    fireEvent.click(screen.getByTestId('workbench-fillet'))
    expect(screen.getByTestId('fillet-edge-count')).toBeTruthy()
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    expect(screen.queryByTestId('fillet-edge-count')).toBeNull()
    // the Fillet pick ended with its panel: Hole is not held off by it
    await waitFor(() => expect(disabled('workbench-hole')).toBe(false))
    expect(document.body.textContent ?? '').not.toMatch(/Fillet: select edges in the viewport/)

    fireEvent.click(screen.getByTestId('dialog-shell-cancel'))
    await waitFor(() => expect(disabled('workbench-fillet')).toBe(false))
    fireEvent.click(screen.getByTestId('workbench-hole'))
    // M5 (New UI is the default): the New UI's prompt for the same pick reads "Click a face to place the hole".
    await waitFor(() => expect(document.body.textContent ?? '').toMatch(/Click a face to place the hole/))
  }, 60_000)

  it('control: Fillet stays armed while its own panel is open', async () => {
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
    fireEvent.click(screen.getByTestId('workbench-fillet'))
    await waitFor(() => expect(document.body.textContent ?? '').toMatch(/Fillet: select edges in the viewport/))
    expect(disabled('workbench-hole')).toBe(true)
  }, 60_000)
})
