// @vitest-environment jsdom
//
// P10-3: Loft and Sweep show their real result as a ghost before Apply, without authoring
// anything, and the ghost goes away with the dialog. Previews never open a blocking modal.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createFakeGeomClient } from './fakeGeomClient'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import { mintRectangleSketch } from './mintRectangleSketch'

const GHOST_ID = '__revolve-preview__'
let restoreCanvas: (() => void) | null = null
beforeEach(() => { restoreCanvas = stubCanvas2d() })
afterEach(() => { cleanup(); restoreCanvas?.(); restoreCanvas = null })

function hooks(): SolidsWorkbenchHooks {
  if (window.__solidsWorkbenchHooks === undefined) throw new Error('workbench hooks unavailable')
  return window.__solidsWorkbenchHooks
}

/** The fake client refuses loft and sweep; here both mint a body, as the real kernel would. */
function clientWithLoftAndSweep() {
  const client = createFakeGeomClient()
  const ok = async () => client.makeRevolve({} as never)
  return Object.assign(client, { makeLoft: ok, makeSweep: ok })
}

async function boot(): Promise<void> {
  render(<SolidsWorkbenchPage createClient={clientWithLoftAndSweep} createSceneRuntime={() => createFakeSceneRuntime()} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i))
  await mintRectangleSketch({ id: 'SK1', plane: 'xy' })
  await mintRectangleSketch({ id: 'SK2', plane: 'xz' })
}

describe('Loft and Sweep live preview (P10-3)', () => {
  it('Loft: the ghost appears before Apply, nothing is authored, and it is gone when the dialog closes', async () => {
    await boot()
    await waitFor(() => expect((screen.getByTestId('workbench-loft') as HTMLButtonElement).disabled).toBe(false))
    const before = hooks().history.size()
    fireEvent.click(screen.getByTestId('workbench-loft'))
    // Loft opens with no sections (#2518); no ghost until the operator picks both.
    await waitFor(() => expect(screen.getByTestId('loft-section1-select')).toBeTruthy())
    expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBeUndefined()
    fireEvent.change(screen.getByTestId('loft-section1-select'), { target: { value: 'SK1' } })
    fireEvent.change(screen.getByTestId('loft-section2-select'), { target: { value: 'SK2' } })
    await waitFor(() => expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBe(true))
    expect(hooks().history.size()).toBe(before)
    expect(screen.queryByTestId('loft-preview-warning')).toBeNull()
    fireEvent.click(screen.getByTestId('dialog-shell-cancel'))
    await waitFor(() => expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBeUndefined())
    expect(hooks().history.size()).toBe(before)
  })

  it('Sweep: the ghost appears before Apply, nothing is authored, and it is gone when the dialog closes', async () => {
    await boot()
    await waitFor(() => expect((screen.getByTestId('workbench-sweep') as HTMLButtonElement).disabled).toBe(false))
    const before = hooks().history.size()
    fireEvent.click(screen.getByTestId('workbench-sweep'))
    // Sweep opens with no profile (#2528); no ghost until the operator picks one.
    await waitFor(() => expect(screen.getByTestId('sweep-profile-select')).toBeTruthy())
    expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBeUndefined()
    fireEvent.change(screen.getByTestId('sweep-profile-select'), { target: { value: 'SK1' } })
    await waitFor(() => expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBe(true))
    expect(hooks().history.size()).toBe(before)
    fireEvent.click(screen.getByTestId('dialog-shell-cancel'))
    await waitFor(() => expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBeUndefined())
  })
})
