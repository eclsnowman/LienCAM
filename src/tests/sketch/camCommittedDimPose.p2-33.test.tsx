// @vitest-environment jsdom
// P2-33 (found on #1943): a committed dimension label in a Toolpath/Setup sketch was placed by raw
// worldToScreen(x, y, 0.4), ignoring the owning part's pose: with the part at x 70, rotationDeg 90
// the label sat 262.9 px from its posed anchor. It now goes through the host's posed projection;
// the Design workbench (no port projection) keeps the surface's own lift.
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { SketchDimensionOverlay } from '../../lib/sketch/sketcher/overlays/SketchDimensionOverlay'
import type { SketcherOverlaysPort } from '../../lib/sketch/sketcher/overlays/port'
import { sketcherToolStore } from '../../lib/sketch/sketcher/toolStore'
import { dimToolClick } from '../../lib/sketch/tools/dimTool'
import { createCamOverlaysPort } from '../../components/viewport/camOverlaysPort'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import type { Sketch } from '../../lib/sketch/types'

afterEach(() => {
  cleanup()
  sketcherToolStore.setState({ tool: 'select', chain: null })
  vi.unstubAllGlobals()
})

const frames = new Map<number, FrameRequestCallback>()
function stubFrames() {
  let next = 0
  frames.clear()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++next, cb); return next })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
}
const frame = () => act(() => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(f => f(0)) })
function sketchWithDim(): Sketch {
  const sketch: Sketch = { id: 's', layers: [{ id: 'l', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
    currentLayerId: 'l', constraints: [], solveStatus: null, dimensions: [], entities: [
      { id: 'line', kind: 'line', start: { x: 10, y: 10 }, end: { x: 10, y: 60 }, construction: false },
      { id: 'circle', kind: 'circle', center: { x: 15.63, y: 30 }, radius: 2.125, construction: false },
    ] }
  const chain = { kind: 'dim' as const, operandIds: [{ entityId: 'circle', site: 'center' as const }, 'line'] }
  sketch.dimensions = [dimToolClick(chain, { x: 18, y: 40 }, 0.1, sketch.entities, () => 'd').dimension!]
  return sketch
}

it('a committed label in a CAM sketch sits on the posed anchor (part at x 70, rotationDeg 90) and follows a move', () => {
  stubFrames()
  const saved = useCamStore.getState()
  const sketch = sketchWithDim()
  const anchor = sketch.dimensions[0].labelAnchor!
  const owner = { id: 'owner', layers2d: [{ id: 'l' }], position: { x: 70, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 90 } } as ImportedGeometry
  const lifts: number[] = []
  try {
    useCamStore.setState({ activeSketch: sketch, sketchSelectedIds: [], sketchDimEditor: null,
      viewer: { ...saved.viewer, mode: 'sketch' }, appSettings: { ...saved.appSettings, displayUnits: 'mm' },
      project: { ...saved.project, geometry: [owner] } })
    const port = createCamOverlaysPort(() => ({
      worldToScreen: (x: number, y: number, z = 0) => { lifts.push(z); return { x: x * 10, y: y * 10 } },
      getLastSketchCursor: () => null,
    }))
    const { container } = render(<SketchDimensionOverlay port={port} />)
    frame()
    const label = container.querySelector<HTMLElement>('[data-dim-id="d"]')!
    // Independent check: rotate 90 degrees, then translate x 70: (70 - y, x).
    const expected = (x: number) => `translate(${((x - anchor.y) * 10).toFixed(1)}px, ${(anchor.x * 10).toFixed(1)}px) translate(-50%, -50%)`
    expect(label.style.transform).toBe(expected(70))
    expect(lifts).toContain(0.4)
    act(() => useCamStore.setState({ project: { ...saved.project, geometry: [{ ...owner, position: { ...owner.position, x: 74 } }] } }))
    frame()
    expect(label.style.transform).toBe(expected(74))
  } finally {
    cleanup()
    useCamStore.setState(saved, true)
  }
})

it('Design (no port projection): a committed label still uses the surface projection with the 0.4 lift', () => {
  stubFrames()
  const sketch = sketchWithDim()
  const anchor = sketch.dimensions[0].labelAnchor!
  const port = {
    useSketch: () => sketch, useIsSketchActive: () => true, useSelectedIds: () => [],
    useDimEditor: () => null, useDisplayUnits: () => 'mm', getSketch: () => sketch,
    getDisplayUnits: () => 'mm', getSurface: () => ({
      worldToScreen: (x: number, y: number, z = 0) => ({ x: 100 + x * 10, y: 200 - y * 10 + z }),
      getLastSketchCursor: () => null,
    }),
  } as unknown as SketcherOverlaysPort
  const { container } = render(<SketchDimensionOverlay port={port} />)
  frame()
  expect(container.querySelector<HTMLElement>('[data-dim-id="d"]')!.style.transform)
    .toBe(`translate(${(100 + anchor.x * 10).toFixed(1)}px, ${(200 - anchor.y * 10 + 0.4).toFixed(1)}px) translate(-50%, -50%)`)
})
