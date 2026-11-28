// @vitest-environment jsdom
//
// P10-3 review fix: a Boolean previews its real result. The scratch world rebuilds the two input
// bodies first, the ghost appears before Apply, nothing is authored, a refusal clears on a valid
// pick, and Cancel removes the ghost and leaves the live inputs alone.

import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createFakeGeomClient } from './fakeGeomClient'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'

afterEach(cleanup)
const GHOST_ID = '__revolve-preview__'

function hooks(): SolidsWorkbenchHooks {
  if (window.__solidsWorkbenchHooks === undefined) throw new Error('workbench hooks unavailable')
  return window.__solidsWorkbenchHooks
}

async function extrude(bodyId: string, distance: string): Promise<void> {
  fireEvent.click(screen.getByTestId('workbench-extrude'))
  const input = screen.getByTestId('extrude-distance').querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: distance } })
  fireEvent.blur(input)
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(hooks().getBodyHandle(bodyId)).not.toBeUndefined())
}

describe('Boolean live preview (P10-3)', () => {
  it('shows the ghost from rebuilt inputs, authors nothing, and cancel removes it', async () => {
    const client = createFakeGeomClient()
    render(<SolidsWorkbenchPage createClient={() => client} createSceneRuntime={() => createFakeSceneRuntime()} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i))
    await mintRectangleSketch()
    await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
    await extrude('F1', '10')
    await extrude('F2', '8')
    const liveF1 = hooks().getBodyHandle('F1')
    const liveF2 = hooks().getBodyHandle('F2')
    const before = hooks().history.size()
    const booleansBefore = client.opCalls.filter((c) => c.op === 'applyBoolean').length

    fireEvent.click(screen.getByTestId('workbench-boolean'))
    fireEvent.change(screen.getByTestId('boolean-target-select'), { target: { value: 'F1' } })
    fireEvent.change(screen.getByTestId('boolean-tool-select'), { target: { value: 'F2' } })
    await waitFor(() => expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBe(true))
    expect(screen.queryByTestId('boolean-preview-warning')).toBeNull()
    expect(client.opCalls.filter((c) => c.op === 'applyBoolean').length).toBeGreaterThan(booleansBefore)
    expect(hooks().history.size()).toBe(before)
    expect(hooks().dag.getNode('F3')).toBeUndefined()

    // A parameter change re-evaluates the ghost without authoring.
    fireEvent.change(screen.getByTestId('boolean-op-select'), { target: { value: 'fuse' } })
    await waitFor(() => expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBe(true))
    expect(hooks().history.size()).toBe(before)

    fireEvent.click(screen.getByTestId('dialog-shell-cancel'))
    await waitFor(() => expect(hooks().getBodyPresentationVisible(GHOST_ID)).toBeUndefined())
    expect(hooks().history.size()).toBe(before)
    expect(hooks().getBodyHandle('F1')).toBe(liveF1)
    expect(hooks().getBodyHandle('F2')).toBe(liveF2)
  })
})
