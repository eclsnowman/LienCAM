// @vitest-environment jsdom
//
// P1-86 follow-up (pick preview census, owner 11-05: "every pick shows what a click will pick ...
// before the click"): with Extrude open, the pointer over a sketch region outlines that region (the
// one a click there takes), moving off every region drops the outline, and closing Extrude drops it.
import { stubCanvas2d } from './stubCanvas2d'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime, type FakeSceneRuntime } from './fakeSceneRuntime'
import type { CreateSceneRuntime } from '../../components/model3d/sceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'
import { PROFILE_PICK_HOVER_COLOR, PROFILE_PICK_UNPICK_COLOR, PROFILE_PICK_UNPICK_WIDTH_PX } from '../../components/model3d/runtime/sketchOutlinePaint'

let restoreCanvas2d: (() => void) | null = null
beforeEach(() => { restoreCanvas2d = stubCanvas2d() })
afterEach(() => { restoreCanvas2d?.(); restoreCanvas2d = null; vi.restoreAllMocks(); cleanup() })

/** Hover outlines in the scene now: profile outlines drawn in the hover colour, or (P2-26) in the
 *  plain sketch colour when the click there gives a held region back. */
function hoverOutlines(runtime: FakeSceneRuntime): number {
  let count = 0
  runtime.scene.traverse((object) => {
    const material = (object as { material?: { color?: { getHex(): number }; linewidth?: number } }).material
    const color = material?.color?.getHex?.()
    if (color === PROFILE_PICK_HOVER_COLOR) count += 1
    else if (color === PROFILE_PICK_UNPICK_COLOR && material?.linewidth === PROFILE_PICK_UNPICK_WIDTH_PX) count += 1
  })
  return count
}

describe('P1-86 hover shows the region an Extrude click takes', () => {
  it('outlines the region under the pointer, drops it off the region and when Extrude closes', async () => {
    let runtime: FakeSceneRuntime | null = null
    const create: CreateSceneRuntime = () => { runtime = createFakeSceneRuntime(); return runtime }
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={create} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })
    await mintRectangleSketch({ width: '40', height: '20', offset: '10' }) // x 10..50
    await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
    const rt = runtime as unknown as FakeSceneRuntime
    const canvas = screen.getByTestId('solids-workbench-canvas')

    rt.rayOverride = { origin: { x: 30, y: 10, z: 1000 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.pointerMove(canvas)
    expect(hoverOutlines(rt)).toBe(0) // no tool waits: nothing outlined

    fireEvent.click(screen.getByTestId('workbench-extrude'))
    fireEvent.pointerMove(canvas)
    await waitFor(() => expect(hoverOutlines(rt)).toBe(1))

    rt.rayOverride = { origin: { x: 75, y: 10, z: 1000 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.pointerMove(canvas)
    expect(hoverOutlines(rt)).toBe(0)

    rt.rayOverride = { origin: { x: 30, y: 10, z: 1000 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.pointerMove(canvas)
    expect(hoverOutlines(rt)).toBe(1)
    fireEvent.click(screen.getByTestId('dialog-shell-cancel'))
    await waitFor(() => expect(hoverOutlines(rt)).toBe(0))
  }, 60_000)
})
