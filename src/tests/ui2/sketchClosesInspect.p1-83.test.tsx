// @vitest-environment jsdom
//
// P1-83 (functional walk 11-22): with the Mass card open, starting a sketch left the sketch's
// Finish and Cancel nowhere on screen; the Mass card kept the Properties slot. Starting a sketch now
// shuts the Inspect tool and the sketch's card (with Finish and Cancel) takes the slot. An Inspect
// tool opened while the sketch is already open is the person's own choice and stays.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from '../model3d/loadTolerantWaitFor'
import { ModelSceneRuntime } from '../../components/model3d/runtime'
import { closeInspect, inspectState, toggleInspectTool } from '../../components/model3d/runtime/inspectSlot'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { BASE_PLANE_FRAMES } from '../../components/model3d/workbench/basePlanes'
import { createLocalGeomService } from '../../geom'
import { fakeCreateSceneRuntime } from '../model3d/fakeSceneRuntime'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { EMPTY_SNAPSHOT, setModelPort } from '../../ui2/model/modelPort'

const SKETCH = { id: 'p183', layers: [], currentLayerId: '', entities: [], constraints: [], dimensions: [], solveStatus: null } as never

async function mountDesign(): Promise<void> {
  setModelPort({ snapshot: () => EMPTY_SNAPSHOT, subscribe: () => () => {}, actions: {} })
  render(
    <>
      <ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={fakeCreateSceneRuntime} />
      <FeatureCard />
    </>,
  )
  await waitFor(() => expect(screen.getByTestId('solids-workbench-canvas')).toBeTruthy())
}

afterEach(() => {
  if (sketchSessionStore.getState().active) sketchSessionStore.end()
  cleanup()
  closeInspect()
  setModelPort(undefined)
})

describe('P1-83: a sketch started with an Inspect card open shows its Finish and Cancel', () => {
  it('Mass open, then a sketch starts: the Mass card shuts and Finish and Cancel are on the card', async () => {
    await mountDesign()
    act(() => toggleInspectTool('mass'))
    await waitFor(() => expect(screen.getByTestId('model-inspect-card').getAttribute('data-tool')).toBe('mass'))
    act(() => { sketchSessionStore.begin('sketch3d:p183', BASE_PLANE_FRAMES.xy, SKETCH) })
    expect(inspectState().tool).toBeNull()
    expect(screen.queryByTestId('model-inspect-card')).toBeNull()
    expect(screen.getByTestId('model-sketch-finish')).toBeTruthy()
    expect(screen.getByTestId('model-sketch-cancel')).toBeTruthy()
  })

  it('every Inspect tool gives way the same way (Measure, Section, Appearance, Parameters)', async () => {
    await mountDesign()
    for (const tool of ['measure', 'section', 'appearance', 'parameters'] as const) {
      act(() => toggleInspectTool(tool))
      expect(inspectState().tool).toBe(tool)
      act(() => { sketchSessionStore.begin(`sketch3d:p183-${tool}`, BASE_PLANE_FRAMES.xy, SKETCH) })
      expect(inspectState().tool).toBeNull()
      expect(screen.getByTestId('model-sketch-finish')).toBeTruthy()
      act(() => { sketchSessionStore.end() })
    }
  })

  it('Mass opened while the sketch is already open stays open until the person closes it', async () => {
    await mountDesign()
    act(() => { sketchSessionStore.begin('sketch3d:p183b', BASE_PLANE_FRAMES.xy, SKETCH) })
    act(() => toggleInspectTool('mass'))
    expect(inspectState().tool).toBe('mass')
    expect(screen.getByTestId('model-inspect-card').getAttribute('data-tool')).toBe('mass')
  })
})
