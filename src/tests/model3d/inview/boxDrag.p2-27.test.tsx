// @vitest-environment jsdom
// P2-27 (owner tryout 11-22, Hole edit): the on-canvas Diameter and Depth boxes cover the work. Each
// drags out of the way by its frame or label and stays where it is dropped while the tool is open; until
// dragged it tracks its handle; a double-click puts it back; a new tool starts every box on its handle.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LinearHandle, type HandleRuntime } from '../../../components/model3d/inview/InViewHandles'
import { linearHandleSpec } from '../../../components/model3d/inview/handleSpec'
import { clampBox, createBoxDrops, dragBoxTo } from '../../../components/model3d/inview/boxDrop'

describe('boxDrop: where a dragged box goes', () => {
  it('moves by the pointer travel, divided by the shell zoom, and stays inside the view', () => {
    const size = { w: 120, h: 28 }, view = { w: 1000, h: 600 }
    expect(dragBoxTo({ x: 300, y: 200 }, { x: 10, y: 10 }, { x: 70, y: -20 }, 1, size, view)).toEqual({ x: 360, y: 170 })
    expect(dragBoxTo({ x: 300, y: 200 }, { x: 10, y: 10 }, { x: 70, y: -20 }, 1.5, size, view)).toEqual({ x: 340, y: 180 })
    // flung past an edge: kept 4 px inside, so it can be grabbed again
    expect(dragBoxTo({ x: 300, y: 200 }, { x: 0, y: 0 }, { x: 5000, y: -5000 }, 1, size, view)).toEqual({ x: 876, y: 4 })
    expect(clampBox({ x: 900, y: 590 }, size, { w: 800, h: 500 })).toEqual({ x: 676, y: 468 })
  })

  it('keeps drops for the open tool and forgets them when another tool opens', () => {
    const drops = createBoxDrops()
    drops.forTool('hole')
    const v0 = drops.version
    drops.set('diameter', { x: 40, y: 50 })
    expect(drops.version).toBeGreaterThan(v0)
    drops.forTool('hole')
    expect(drops.get('diameter')).toEqual({ x: 40, y: 50 })
    drops.release('diameter')
    expect(drops.get('diameter')).toBeUndefined()
    drops.set('depth', { x: 1, y: 2 })
    drops.forTool('extrude')
    expect(drops.get('depth')).toBeUndefined()
  })
})

// a camera that maps world mm straight to view px; the hole's centre moves when `centre` changes
let frames: FrameRequestCallback[] = []
const runFrames = () => { for (let i = 0; i < 3; i += 1) { const f = frames; frames = []; for (const cb of f) cb(0) } }
beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  HTMLElement.prototype.setPointerCapture = () => {}
  HTMLElement.prototype.releasePointerCapture = () => {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.innerHTML = '' })

function setup() {
  const host = document.createElement('div')
  Object.defineProperty(host, 'clientWidth', { value: 1600 })
  Object.defineProperty(host, 'clientHeight', { value: 900 })
  document.body.appendChild(host)
  const runtime: HandleRuntime = {
    projectToCanvas: (p) => ({ x: 400 + p.x * 10, y: 400 - p.y * 10 }),
    screenToRay: () => ({ origin: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: -1 } }) as never,
    addObject: () => {}, removeObject: () => {}, requestRender: () => {},
  }
  const runtimeRef = { current: runtime }
  const canvasRef = { current: document.createElement('canvas') }
  const card = { setField: vi.fn() }
  const drops = createBoxDrops()
  drops.forTool('hole')
  const spec = (x: number) => linearHandleSpec({ fieldId: 'diameter', label: 'Diameter', value: 6, anchor: [x, 0, 0], dir: [1, 0, 0], scale: 0.5 })
  const view = (x: number) => <LinearHandle spec={spec(x)} card={card} runtimeRef={runtimeRef} canvasRef={canvasRef} host={host} drops={drops} />
  const r = render(view(0), { container: host })
  act(runFrames)
  const box = () => r.getByTestId('inview-box-diameter') as HTMLElement
  const at = () => ({ x: Number(box().dataset.bx), y: Number(box().dataset.by) })
  const moveHole = (x: number) => { r.rerender(view(x)); act(runFrames) }
  return { r, box, at, moveHole, drops, card }
}

describe('Hole edit: the Diameter box drags aside', () => {
  it('tracks the hole until it is dragged', () => {
    const { at, moveHole } = setup()
    const before = at()
    moveHole(20) // the hole moves 200 px right in the view
    expect(at().x - before.x).toBeCloseTo(200, 6)
  })

  it('drags by its frame, stays where dropped while the hole moves, and a double-click puts it back', () => {
    const { box, at, moveHole, drops } = setup()
    const before = at()
    fireEvent.pointerDown(box(), { button: 0, pointerId: 1, clientX: 500, clientY: 500 })
    fireEvent.pointerMove(box(), { pointerId: 1, clientX: 380, clientY: 760 })
    fireEvent.pointerUp(box(), { pointerId: 1, clientX: 380, clientY: 760 })
    act(runFrames)
    expect(at()).toEqual({ x: before.x - 120, y: before.y + 260 })
    expect(box().dataset.dropped).toBe('')
    expect(drops.get('diameter')).toEqual(at())
    moveHole(20)
    expect(at()).toEqual({ x: before.x - 120, y: before.y + 260 })
    fireEvent.doubleClick(box())
    act(runFrames)
    expect(box().dataset.dropped).toBeUndefined()
    expect(at().x - before.x).toBeCloseTo(200, 6) // back on the hole, which moved 200 px
  })

  it('a press in the number field types; it does not start a box drag', () => {
    const { box, at, r, card } = setup()
    const before = at()
    const input = r.getByTestId('inview-value-diameter').querySelector('input') ?? r.getByTestId('inview-value-diameter')
    fireEvent.pointerDown(input, { button: 0, pointerId: 2, clientX: 500, clientY: 500 })
    fireEvent.pointerMove(box(), { pointerId: 2, clientX: 300, clientY: 300 })
    act(runFrames)
    expect(at()).toEqual(before)
    expect(card.setField).not.toHaveBeenCalled()
  })
})
