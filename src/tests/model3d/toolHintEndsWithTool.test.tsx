// @vitest-environment jsdom
//
// Part editor audit (11-04): after Esc closed Fillet, the console pill still read "Fillet: select
// edges in the viewport." Its hint line is a console event and nothing newer arrived. A tool's hint
// line now ends with the tool, and the pill skips ended hint lines; the console keeps them.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { useCamStore } from '../../store'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'
import { pillEvent } from '../../ui2/home/pillEvent'
import { endedToolHints } from '../../components/model3d/runtime/toolHintLines'

afterEach(cleanup)

const FILLET_LINE = 'Fillet: select edges in the viewport.'
const pill = () => pillEvent(useCamStore.getState().consoleEvents, 'design', endedToolHints())?.message ?? null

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

describe('a tool hint line ends with its tool', () => {
  it('Esc on Fillet: the pill no longer shows the Fillet line, and the console still has it', async () => {
    await box()
    fireEvent.click(screen.getByTestId('workbench-fillet'))
    await waitFor(() => expect(pill()).toBe(FILLET_LINE))
    fireEvent.keyDown(screen.getByTestId('workbench-fillet'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('fillet-radius')).toBeNull())
    await waitFor(() => expect(pill()).not.toBe(FILLET_LINE))
    expect(useCamStore.getState().consoleEvents.some((e) => e.message === FILLET_LINE)).toBe(true)
  }, 60_000)

  it('Fillet then Extrude: the pill shows Extrude, never the Fillet line again', async () => {
    await box()
    fireEvent.click(screen.getByTestId('workbench-fillet'))
    await waitFor(() => expect(pill()).toBe(FILLET_LINE))
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    fireEvent.click(screen.getByTestId('dialog-shell-cancel'))
    await waitFor(() => expect(screen.queryByTestId('extrude-distance')).toBeNull())
    await waitFor(() => expect(pill()).not.toBe(FILLET_LINE))
  }, 60_000)

  it('control: while Fillet is open the pill keeps its line', async () => {
    await box()
    fireEvent.click(screen.getByTestId('workbench-fillet'))
    await waitFor(() => expect(pill()).toBe(FILLET_LINE))
    await new Promise((r) => setTimeout(r, 300))
    expect(pill()).toBe(FILLET_LINE)
  }, 60_000)
})
