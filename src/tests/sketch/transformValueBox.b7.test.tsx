// @vitest-environment jsdom
//
// In-view handles B7: the placed sketch Move / Rotate / Scale values beside the geometry. The box
// edits the SAME chain values as the bottom confirm overlay (which stays), so both always agree;
// Enter applies through the overlay's own Apply (its one undo step), Esc goes back one step.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import type { Sketch } from '../../lib/sketch/types'
import type { SketcherOverlaysPort, SketcherOverlaySurface } from '../../lib/sketch/sketcher'
import {
  transformBoxAnchor, transformBoxFields, transformBoxValue,
} from '../../lib/sketch/sketcher/overlays/transformBox'
import type { TransformChainState } from '../../lib/sketch/tools/transformTools'

let SketchConfirmOverlay: typeof import('../../lib/sketch/sketcher/overlays/SketchConfirmOverlay').SketchConfirmOverlay
let sketcherToolStore: typeof import('../../lib/sketch/sketcher').sketcherToolStore
let sketcherTools: typeof import('../../lib/sketch/sketcher/toolController').sketcherTools

beforeAll(async () => {
  ;({ SketchConfirmOverlay } = await import('../../lib/sketch/sketcher/overlays/SketchConfirmOverlay'))
  ;({ sketcherToolStore } = await import('../../lib/sketch/sketcher'))
  ;({ sketcherTools } = await import('../../lib/sketch/sketcher/toolController'))
})

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const sketch: Sketch = {
  id: 's', layers: [{ id: 'l', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }], currentLayerId: 'l',
  entities: [{ id: 'e1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }] as Sketch['entities'],
  constraints: [], dimensions: [], solveStatus: null,
}

// a plain projection: 1 mm = 2 px, origin at (100, 100)
const surface: SketcherOverlaySurface = {
  worldToScreen: (x, y) => ({ x: 100 + 2 * x, y: 100 - 2 * y }),
  getLastSketchCursor: () => null,
}

function makePort(): SketcherOverlaysPort {
  return {
    useIsSketchActive: () => true, useSketch: () => sketch, useDisplayUnits: () => 'mm',
    useSelectedIds: () => [], useDimEditor: () => null, useTextEditId: () => null, useTextDraft: () => '',
    getSketch: () => sketch, getDisplayUnits: () => 'mm', getSurface: () => surface,
  } as unknown as SketcherOverlaysPort
}

function chain(op: TransformChainState['op'], extra: Partial<TransformChainState> = {}): TransformChainState {
  return {
    kind: 'transform', op, ids: ['e1'], confirmed: true,
    base: { x: 0, y: 0 }, ref: { x: 10, y: 0 }, target: op === 'move' ? null : { x: 0, y: 10 },
    dx: 10, dy: 0, angleDeg: 90, factor: 2, keepOriginal: false, ...extra,
  }
}

function arm(op: TransformChainState['op'], extra: Partial<TransformChainState> = {}) {
  sketcherToolStore.__reset()
  sketcherToolStore.setState({ tool: op, chain: chain(op, extra) } as never)
}

const box = () => document.querySelector('[data-testid="sketch-transform-box"]') as HTMLElement | null
const boxField = (id: string) => document.querySelector(`[data-testid="sketch-transform-box-${id}"]`) as HTMLInputElement
function bottomField(label: string): HTMLInputElement {
  for (const l of document.querySelectorAll('.sketch-confirm-overlay .sketch-confirm-field')) {
    if (l.querySelector('span')?.textContent === label) return l.querySelector('input')!
  }
  throw new Error(`bottom field ${label} not found`)
}

describe('B7 box helpers', () => {
  it('shows dX / dY for Move, the angle for Rotate and the factor for Scale', () => {
    expect(transformBoxFields('move').map(f => f.id)).toEqual(['dx', 'dy'])
    expect(transformBoxFields('rotate').map(f => f.id)).toEqual(['angleDeg'])
    expect(transformBoxFields('scale').map(f => f.id)).toEqual(['factor'])
  })
  it('sits at the moved base point for Move, and at the centre or base otherwise', () => {
    expect(transformBoxAnchor(chain('move', { base: { x: 3, y: 4 }, dx: 10, dy: -2 }))).toEqual({ x: 13, y: 2 })
    expect(transformBoxAnchor(chain('rotate', { base: { x: 3, y: 4 } }))).toEqual({ x: 3, y: 4 })
    expect(transformBoxAnchor(chain('scale', { base: null }))).toBeNull()
  })
  it('reads lengths in display units, angles in degrees, and refuses bad text', () => {
    expect(transformBoxValue('length', '1', 'inch')).toBeCloseTo(25.4)
    expect(transformBoxValue('angle', '45', 'mm')).toBeCloseTo(45)
    expect(transformBoxValue('number', '1.5', 'inch')).toBeCloseTo(1.5)
    expect(transformBoxValue('length', 'abc', 'mm')).toBeNull()
  })
})

describe('B7 box beside a placed sketch transform', () => {
  beforeEach(() => { arm('move') })

  it('is absent until the placement clicks are done', () => {
    arm('move', { confirmed: false })
    render(<SketchConfirmOverlay port={makePort()} />)
    expect(box()).toBeNull()
  })

  it('sits beside the moved base point, not at the bottom bar', () => {
    render(<SketchConfirmOverlay port={makePort()} />)
    expect(box()).not.toBeNull()
    // base (0,0) + (10,0) -> screen (120, 100), plus the 16 px gap
    expect(box()!.style.transform).toBe('translate(136.0px, 116.0px)')
    expect(boxField('dx').value).toBe('10')
    expect(boxField('dy').value).toBe('0')
  })

  it('a typed dX writes the same chain value the bottom bar shows', () => {
    render(<SketchConfirmOverlay port={makePort()} />)
    act(() => { fireEvent.focus(boxField('dx')); fireEvent.change(boxField('dx'), { target: { value: '25' } }) })
    const ch = sketcherToolStore.getState().chain as TransformChainState
    expect(ch.dx).toBe(25)
    expect(bottomField('dX').value).toBe('25')
  })

  it('Enter applies through the overlay Apply once; Esc goes back one step', () => {
    const apply = vi.spyOn(sketcherTools, 'overlayApply').mockImplementation(() => {})
    const esc = vi.spyOn(sketcherTools, 'escape').mockImplementation(() => true)
    render(<SketchConfirmOverlay port={makePort()} />)
    fireEvent.change(boxField('dy'), { target: { value: '-4' } })
    fireEvent.keyDown(boxField('dy'), { key: 'Enter' })
    expect(apply).toHaveBeenCalledTimes(1)
    expect((sketcherToolStore.getState().chain as TransformChainState).dy).toBe(-4)
    fireEvent.keyDown(boxField('dx'), { key: 'Escape' })
    expect(esc).toHaveBeenCalledTimes(1)
  })

  it('bad text never applies', () => {
    const apply = vi.spyOn(sketcherTools, 'overlayApply').mockImplementation(() => {})
    render(<SketchConfirmOverlay port={makePort()} />)
    fireEvent.change(boxField('dx'), { target: { value: 'abc' } })
    fireEvent.keyDown(boxField('dx'), { key: 'Enter' })
    expect(apply).not.toHaveBeenCalled()
    expect((sketcherToolStore.getState().chain as TransformChainState).dx).toBe(10)
  })

  it('Rotate shows its angle at the centre, Scale its factor at the base', () => {
    arm('rotate', { base: { x: 5, y: 5 } })
    const { unmount } = render(<SketchConfirmOverlay port={makePort()} />)
    expect(boxField('angleDeg').value).toBe('90')
    expect(box()!.style.transform).toBe('translate(126.0px, 106.0px)')
    unmount()
    arm('scale')
    render(<SketchConfirmOverlay port={makePort()} />)
    expect(boxField('factor').value).toBe('2')
  })
})
