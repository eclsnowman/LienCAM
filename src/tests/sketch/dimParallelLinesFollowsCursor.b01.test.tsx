// @vitest-environment jsdom
// Workflow review B-01/B-02, follow-up to #352: between two parallel lines
//  1. the first drop is not clamped: the bar follows the cursor wherever it is pulled, either side;
//  2. the preview badge sits where the stored label lands (centred on the label anchor, on the
//     bar), not beside the pointer with a connector, so what you see is what you get.
// Point-to-line and other dimensions keep the SKC-72 clamp and the WO-2748 beside-the-cursor badge.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import { resolveDimPlacement } from '../../lib/sketch/tools/dimPlacement'
import { SketchDimensionOverlay } from '../../lib/sketch/sketcher/overlays/SketchDimensionOverlay'
import type { SketcherOverlaysPort } from '../../lib/sketch/sketcher/overlays/port'
import { sketcherToolStore } from '../../lib/sketch/sketcher/toolStore'
import type { Sketch, SketchEntity, Vec2 } from '../../lib/sketch/types'

const line = (id: string, x1: number, y1: number, x2: number, y2: number): SketchEntity =>
  ({ id, kind: 'line', construction: false, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } })
// Two parallel horizontal lines 40 long, 20 apart, and a short vertical line whose end point gives a point-to-line control.
const TOP = line('top', 0, 20, 40, 20)
const BOTTOM = line('bottom', 0, 0, 40, 0)
const PT = line('p', 60, 50, 60, 51)
const ENTS = [TOP, BOTTOM, PT]

const place = (ids: unknown[], cursor: Vec2) =>
  resolveDimPlacement(ENTS, ids as never, cursor, { tickWorld: 1, clampInitial: true })!

describe('B-01: the first drop between parallel lines follows the cursor', () => {
  it.each([[140, 10], [-100, 10], [20, 150], [20, -130]])('pulled to (%d, %d) the label lands at the cursor', (x, y) => {
    const r = place(['top', 'bottom'], { x, y })
    expect(r.kind).toBe('distancePL')
    expect(r.value).toBeCloseTo(20, 9)
    expect(r.labelAnchor.x).toBeCloseTo(x, 9)
    expect(r.labelAnchor.y).toBeCloseTo(y, 9)
  })

  it('a point-to-line distance keeps the first-drop clamp (SKC-72)', () => {
    const r = place([{ entityId: 'p', site: 'start' }, 'bottom'], { x: 300, y: 25 })
    expect(r.kind).toBe('distancePL')
    expect(r.labelAnchor.x).toBeLessThan(150)
  })
})

// ---- overlay: the preview badge -------------------------------------------------------------
let sketch: Sketch | null, cursor: Vec2 | null
let frames: Map<number, FrameRequestCallback>, nextFrame: number
const scale = 10
const port = {
  useSketch: () => sketch, useIsSketchActive: () => true, useSelectedIds: () => [],
  useDimEditor: () => null, useDisplayUnits: () => 'mm', getSketch: () => sketch,
  getDisplayUnits: () => 'mm', getSurface: () => ({
    worldToScreen: (x: number, y: number) => ({ x: x * scale, y: y * scale }),
    getLastSketchCursor: () => cursor,
  }), closeDimensionEditor: vi.fn(), commitDimensionValue: vi.fn(), toggleDimensionDriving: vi.fn(),
} as unknown as SketcherOverlaysPort
const rect = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, toJSON: () => ({}) }) as DOMRect
const frame = () => act(() => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(f => f(0)) })

beforeEach(() => {
  sketch = { id: 's', layers: [{ id: 'l', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }], currentLayerId: 'l',
    constraints: [], solveStatus: null, entities: ENTS, dimensions: [] } as unknown as Sketch
  cursor = null; frames = new Map(); nextFrame = 0
  vi.stubGlobal('PointerEvent', MouseEvent)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains('sketch-dim-layer')) return rect(100, 50, 800, 600)
    if (this.classList.contains('sketch-dim-preview')) {
      const m = (this as HTMLElement).style.transform.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/)
      return m ? rect(100 + Number(m[1]), 50 + Number(m[2]), 100, 20) : rect(0, 0, 0, 0)
    }
    return rect(0, 0, 0, 0)
  })
})

function preview(ids: unknown[], at: Vec2) {
  cursor = at
  act(() => sketcherToolStore.setState({ tool: 'smart-dimension', chain: { kind: 'dim', operandIds: ids } as never }))
  const { container } = render(<SketchDimensionOverlay port={port} />)
  fireEvent.pointerMove(window, { clientX: 100 + at.x * scale, clientY: 50 + at.y * scale })
  frame()
  return container
}
const badgeStyle = (c: HTMLElement) => (c.querySelector('.sketch-dim-preview') as HTMLElement).style.transform
const connectorShown = (c: HTMLElement) => {
  const l = c.querySelector('.sketch-dim-preview-connector line') as SVGElement | null
  return l !== null && l.style.display !== 'none'
}

describe('B-02: the preview badge sits where the stored label lands', () => {
  it('parallel lines: centred on the label anchor (the cursor, on the bar), no connector', () => {
    const c = preview(['top', 'bottom'], { x: 70, y: 10 })
    expect(badgeStyle(c)).toBe('translate(700.0px, 100.0px) translate(-50%, -50%)')
    expect(connectorShown(c)).toBe(false)
  })

  it('a point-to-line distance keeps the beside-the-cursor badge (WO-2748)', () => {
    const c = preview([{ entityId: 'p', site: 'start' }, 'bottom'], { x: 62, y: 25 })
    expect(badgeStyle(c)).toContain('translate(634.0px, 264.0px)')
  })
})
