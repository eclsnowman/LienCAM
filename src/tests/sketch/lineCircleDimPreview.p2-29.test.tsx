// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { SketchDimensionOverlay } from '../../lib/sketch/sketcher/overlays/SketchDimensionOverlay'
import type { SketcherOverlaysPort } from '../../lib/sketch/sketcher/overlays/port'
import { sketcherToolStore } from '../../lib/sketch/sketcher/toolStore'
import { dimToolClick } from '../../lib/sketch/tools/dimTool'
import { createCamOverlaysPort } from '../../components/viewport/camOverlaysPort'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import type { Sketch, Vec2 } from '../../lib/sketch/types'

afterEach(() => {
  cleanup()
  sketcherToolStore.setState({ tool: 'select', chain: null })
  vi.unstubAllGlobals()
})

it('places the line-to-circle preview label at the committed anchor without a cursor leader', () => {
  const sketch: Sketch = { id: 's', layers: [], currentLayerId: 'l', constraints: [],
    solveStatus: null, dimensions: [], entities: [
      { id: 'line', kind: 'line', start: { x: 0, y: -10 }, end: { x: 0, y: 10 }, construction: false },
      { id: 'circle', kind: 'circle', center: { x: 15, y: 0 }, radius: 5, construction: false },
    ] }
  const cursor: Vec2 = { x: 50, y: 40 }
  const chain = { kind: 'dim' as const, operandIds: ['line', { entityId: 'circle', site: 'center' as const }] }
  const frames = new Map<number, FrameRequestCallback>()
  let nextFrame = 0
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.stubGlobal('PointerEvent', MouseEvent)
  const port = {
    useSketch: () => sketch, useIsSketchActive: () => true, useSelectedIds: () => [],
    useDimEditor: () => null, useDisplayUnits: () => 'mm', getSketch: () => sketch,
    getDisplayUnits: () => 'mm', getSurface: () => ({
      worldToScreen: (x: number, y: number, z = 0) => ({ x: 100 + x * 10, y: 200 - y * 10 + z }),
      getLastSketchCursor: () => cursor,
    }),
  } as unknown as SketcherOverlaysPort
  sketcherToolStore.setState({ tool: 'smart-dimension', chain })
  const { container, rerender } = render(<SketchDimensionOverlay port={port} />)
  const preview = container.querySelector<HTMLElement>('.sketch-dim-preview')!
  fireEvent.pointerMove(window, { clientX: 600, clientY: 600 })
  act(() => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(f => f(0)) })
  expect(preview.dataset.onAnchor).toBe('1')
  expect(container.querySelector<SVGElement>('.sketch-dim-preview-connector line')!.style.display).toBe('none')
  expect(container.querySelector<HTMLElement>('.sketch-dim-preview-mode')!.style.display).toBe('none')
  const previewTransform = preview.style.transform
  const placed = dimToolClick(chain, cursor, 0.1, sketch.entities, () => 'd').dimension!
  expect(placed.kind).toBe('distancePL')
  expect(placed.labelAnchor).not.toEqual(cursor)
  sketch.dimensions = [placed]
  act(() => sketcherToolStore.setState({ chain: null }))
  rerender(<SketchDimensionOverlay port={port} />)
  act(() => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(f => f(0)) })
  expect(container.querySelector<HTMLElement>('[data-dim-id="d"]')!.style.transform).toBe(previewTransform)
  expect(container.querySelector('[data-dim-id="d"]')!.textContent).toBe('15.00')
})

it('projects the circle-to-line badge through the translated and rotated CAM owner pose', () => {
  const saved = useCamStore.getState()
  const sketch: Sketch = { id: 's', layers: [{ id: 'l', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
    currentLayerId: 'l', constraints: [], solveStatus: null, dimensions: [], entities: [
      { id: 'line', kind: 'line', start: { x: 10, y: 10 }, end: { x: 10, y: 60 }, construction: false },
      { id: 'circle', kind: 'circle', center: { x: 15.63, y: 30 }, radius: 2.125, construction: false },
    ] }
  const cursor = { x: 18, y: 40 }
  const chain = { kind: 'dim' as const, operandIds: [{ entityId: 'circle', site: 'center' as const }, 'line'] }
  const frames = new Map<number, FrameRequestCallback>()
  let nextFrame = 0
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  const frame = () => act(() => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(f => f(0)) })
  const owner = { id: 'owner', layers2d: [{ id: 'l' }],
    position: { x: 70, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 90 } } as ImportedGeometry
  try {
    useCamStore.setState({ activeSketch: sketch, sketchSelectedIds: [], sketchDimEditor: null,
      viewer: { ...saved.viewer, mode: 'sketch' },
      appSettings: { ...saved.appSettings, displayUnits: 'mm' },
      project: { ...saved.project, geometry: [owner] } })
    const port = createCamOverlaysPort(() => ({
      worldToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10 }),
      getLastSketchCursor: () => cursor,
    }))
    sketcherToolStore.setState({ tool: 'smart-dimension', chain })
    const { container } = render(<SketchDimensionOverlay port={port} />)
    frame()
    const preview = container.querySelector<HTMLElement>('.sketch-dim-preview')!
    const anchor = dimToolClick(chain, cursor, 0.1, sketch.entities, () => 'd').dimension!.labelAnchor!
    // Independent 90-degree rotation then x=70 translation: (70-y, x).
    const expected = (x: number) => `translate(${((x - anchor.y) * 10).toFixed(1)}px, ${(anchor.x * 10).toFixed(1)}px) translate(-50%, -50%)`
    expect(preview.style.transform).toBe(expected(70))
    expect(container.querySelector<SVGElement>('.sketch-dim-preview-connector line')!.style.display).toBe('none')
    act(() => useCamStore.setState({ project: { ...saved.project, geometry: [
      { ...owner, position: { ...owner.position, x: 74 } },
    ] } }))
    frame()
    expect(preview.style.transform).toBe(expected(74))
  } finally {
    cleanup()
    useCamStore.setState(saved, true)
  }
})
