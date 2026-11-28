// @vitest-environment jsdom
//
// Knob walk (11-02): one editor at a time. With a feature's edit open (Fillet: its card, its edge
// pick and its "Click edges" strip), opening a sketch left that edit open over the sketch, so two
// editors were live at once. Opening a sketch now closes any open feature edit and its pick, as
// leaving the workspace does (spec 3.2 steps 1-2); nothing applied is lost.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createFakeGeomClient } from './fakeGeomClient'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'
import { enterBasePlaneSketchViaPick } from './enterBasePlaneSketch'

afterEach(cleanup)

function hooks(): SolidsWorkbenchHooks {
  const value = window.__solidsWorkbenchHooks
  if (value === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return value
}

const sessionOpen = () => screen.queryByTestId('workbench-package-sketch-toolbar') !== null

describe('opening a sketch closes an open feature edit', () => {
  it('Fillet is open, then a saved sketch is opened from its row (Edit): the Fillet card and its pick close', async () => {
    const runtime = createFakeSceneRuntime()
    render(<SolidsWorkbenchPage createClient={() => createFakeGeomClient()} createSceneRuntime={() => runtime} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i))
    await mintRectangleSketch()
    await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F1')).not.toBeUndefined())

    // a saved sketch on XY (the knob's "Shaft profile"): open it, finish it
    const before = new Set(hooks().dag.nodeIds())
    enterBasePlaneSketchViaPick(runtime, 'xy')
    await waitFor(() => expect(sessionOpen()).toBe(true))
    fireEvent.click(screen.getByTestId('workbench-finish-package-sketch'))
    await waitFor(() => expect(sessionOpen()).toBe(false))
    const sketchId = hooks().dag.nodeIds().find(id => !before.has(id) && hooks().dag.getNode(id)?.kind === 'sketch')
    if (sketchId === undefined) throw new Error('the finished sketch must be in the document')

    fireEvent.click(screen.getByTestId('workbench-fillet'))
    await waitFor(() => expect(screen.queryByTestId('fillet-workspace-palette')).not.toBeNull())

    const entry = hooks().editEntryFor(sketchId)
    if (entry === undefined || !('onEdit' in entry)) throw new Error('the sketch row offers Edit')
    act(() => { entry.onEdit() })
    await waitFor(() => expect(sessionOpen()).toBe(true))
    expect(screen.queryByTestId('fillet-workspace-palette'), 'the Fillet edit closed as the sketch opened').toBeNull()
  })
})
