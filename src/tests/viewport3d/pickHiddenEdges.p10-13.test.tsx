// @vitest-environment jsdom
//
// P10-13 (outside audit 11-25): a selection filter that lets an edge behind a face be hovered and picked
// without rotating. A machinist about to fillet the far bottom edge of a block sees it through the top
// face; with "Pick hidden edges" on, the pointer over it lights it and a click takes it. With the filter
// off nothing changes: the face in front still hides the edge (WO-2077).
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PerspectiveCamera, Ray, Vector3 } from 'three'
import { GeometryCache } from '../../viewport3d/GeometryCache'
import { PickEngine } from '../../viewport3d/PickEngine'
import { pickAcrossBodies } from '../../viewport3d/multiBodyPick'
import { makeBoxTessBuffers } from '../../viewport3d/fixtures'
import { screenSpaceEdgePickThresholds } from '../../viewport3d/screenSpacePick'
import { createEdgeInteractionOverlay } from '../../viewport3d/interactionPresentation'
import { idleDesignPickHit } from '../../components/model3d/runtime/idlePick'
import { usePickHiddenEdges } from '../../store/pickHiddenEdges'
// imported at the top so its cold transform counts in collect, not in the toolbar test's time
import { ModelViewToolbar } from '../../ui2/model/viewFurniture'

// a 20 x 20 x 10 block seen from the front and above, the default kind of Design view
const camera = new PerspectiveCamera(45, 1.5, 0.1, 2000)
camera.position.set(0, -60, 40)
camera.lookAt(0, 0, 0)
camera.updateMatrixWorld(true)
const rayTo = (x: number, y: number, z: number) =>
  new Ray(camera.position.clone(), new Vector3(x, y, z).sub(camera.position).normalize())

function block() {
  const cache = new GeometryCache()
  cache.ingest('block', makeBoxTessBuffers({ size: { x: 20, y: 20, z: 10 } }))
  return { cache, engine: new PickEngine(cache) }
}

afterEach(() => { cleanup(); usePickHiddenEdges.getState().setOn(false) })

describe('pick hidden edges (P10-13)', () => {
  // the far bottom edge (y = +10, z = -5) sits behind the top face from this camera
  const rear = rayTo(0, 10, -5)

  it('off: the top face hides the far bottom edge, so the pointer there finds the face, as before', () => {
    const { cache, engine } = block()
    const pickBy = (f: 'edge' | 'face' | 'body' | 'vertex') =>
      pickAcrossBodies(cache, engine, ['block'], rear, f, f === 'edge' ? screenSpaceEdgePickThresholds(camera, 800, rear) : undefined)
    expect(pickBy('edge')).toBeNull()
    expect(idleDesignPickHit(pickBy)?.kind).toBe('face')
    cache.disposeAll()
  })

  it('on: the same pointer lights and picks the far bottom edge, with no rotating', () => {
    const { cache, engine } = block()
    const pickBy = (f: 'edge' | 'face' | 'body' | 'vertex') =>
      pickAcrossBodies(cache, engine, ['block'], rear, f, f === 'edge' ? { ...screenSpaceEdgePickThresholds(camera, 800, rear), edgeThroughFaces: true } : undefined)
    const hit = idleDesignPickHit(pickBy)
    expect(hit?.kind).toBe('edge')
    expect(hit?.point.y).toBeCloseTo(10, 5)
    expect(hit?.point.z).toBeCloseTo(-5, 5)
    cache.disposeAll()
  })

  it('on: a visible front edge under the pointer still wins over the hidden ones', () => {
    const { cache, engine } = block()
    const front = rayTo(0, -10, 5)
    const hit = engine.pick('block', front, 'edge', { ...screenSpaceEdgePickThresholds(camera, 800, front), edgeThroughFaces: true })
    expect(hit?.point).toEqual({ x: expect.closeTo(0, 4), y: -10, z: 5 })
    cache.disposeAll()
  })

  it('a lit edge draws over the faces only while the filter is on', () => {
    const args = { polylinePositions: new Float32Array([0, 0, 0, 1, 0, 0]), variant: 'hovered' as const, resolution: { width: 800, height: 600 } }
    const normal = createEdgeInteractionOverlay(args)!
    const onTop = createEdgeInteractionOverlay({ ...args, onTop: true })!
    expect((normal.material as unknown as { depthTest: boolean }).depthTest).toBe(true)
    expect((onTop.material as unknown as { depthTest: boolean }).depthTest).toBe(false)
    normal.geometry.dispose(); onTop.geometry.dispose()
  })

  it('the Design view toolbar turns the filter on and off', async () => {
    render(<div className="ui2-overlays"><ModelViewToolbar /></div>)
    const button = await screen.findByTestId('ui2-vtool-model-hidden-edges')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    act(() => { fireEvent.click(button) })
    expect(usePickHiddenEdges.getState().on).toBe(true)
    expect(screen.getByTestId('ui2-vtool-model-hidden-edges').getAttribute('aria-pressed')).toBe('true')
    act(() => { fireEvent.click(screen.getByTestId('ui2-vtool-model-hidden-edges')) })
    expect(usePickHiddenEdges.getState().on).toBe(false)
  })
})
