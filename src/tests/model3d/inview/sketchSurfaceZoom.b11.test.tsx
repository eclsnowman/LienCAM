// @vitest-environment jsdom
// In-view handles B11: the part editor's sketch overlay surface answers in the overlay host's own
// (CSS-zoomed) px. Fails on the base: at the New UI's Auto 1.5 (3840) every sketch label and value box
// (dimension labels, the draw value box, the B7/B10 boxes) landed 1.5x off its geometry.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkbenchOverlaySurface } from '../../../components/model3d/workbench/workbenchOverlaysPort'

const rect = (x: number, y: number, w: number, h: number) =>
  ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect

function surfaceAt(zoom: number | undefined) {
  const canvas = document.createElement('canvas'), container = document.createElement('div')
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect(106, 56, 1200, 900))
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(100, 50, 1200, 900))
  if (zoom !== undefined) Object.defineProperty(container, 'currentCSSZoom', { configurable: true, value: zoom })
  return createWorkbenchOverlaySurface({
    canvas, container,
    getFrame: () => ({ origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }),
    getLastCursor: () => null,
    // a point at world (x, y) projects to screen px (10x, 10y)
    runtime: { projectToCanvas: (p: { x: number; y: number }) => ({ x: p.x * 10, y: p.y * 10 }) } as never,
  })
}

afterEach(() => { vi.restoreAllMocks() })

describe('B11 sketch overlay surface in the zoomed shell', () => {
  it('unzoomed: canvas px plus the host gutter, as before', () => {
    expect(surfaceAt(undefined).worldToScreen(30, 45)).toEqual({ x: 306, y: 456 })
    expect(surfaceAt(1).worldToScreen(30, 45)).toEqual({ x: 306, y: 456 })
  })
  it('at 1.5 zoom: the same point in the host\'s zoomed px', () => {
    const p = surfaceAt(1.5).worldToScreen(30, 45)
    expect(p.x).toBeCloseTo(204)
    expect(p.y).toBeCloseTo(304)
  })
  it('behind the camera stays the off-screen sentinel', () => {
    const canvas = document.createElement('canvas'), container = document.createElement('div')
    Object.defineProperty(container, 'currentCSSZoom', { configurable: true, value: 1.5 })
    const s = createWorkbenchOverlaySurface({
      canvas, container, getFrame: () => ({ origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }),
      getLastCursor: () => null, runtime: { projectToCanvas: () => null } as never,
    })
    expect(s.worldToScreen(1, 1)).toEqual({ x: -10_000, y: -10_000 })
  })
})
