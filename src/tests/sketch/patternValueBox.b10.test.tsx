// @vitest-environment jsdom
//
// In-view handles B10: a placed sketch pattern's values beside its ghost copies (as B7 does for
// Move / Rotate / Scale). The box edits the SAME store values as the bottom confirm overlay (which
// stays), so both always agree; Enter applies through the overlay's own Apply, Esc goes back.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import type { Sketch } from '../../lib/sketch/types'
import type { SketcherOverlaysPort, SketcherOverlaySurface } from '../../lib/sketch/sketcher'
import { patternBoxAnchor, patternBoxFields, patternBoxValue } from '../../lib/sketch/sketcher/overlays/patternBox'
import type { CircularPatternChainState, LinearPatternChainState } from '../../lib/sketch/tools/patternTools'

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

const lin = (extra: Partial<LinearPatternChainState> = {}): LinearPatternChainState =>
  ({ kind: 'linpat', ids: ['e1'], confirmed: true, anchor: { x: 0, y: 0 }, vector: { x: 15, y: 0 }, ...extra })
const circ = (extra: Partial<CircularPatternChainState> = {}): CircularPatternChainState =>
  ({ kind: 'circpat', ids: ['e1'], confirmed: true, center: { x: 5, y: 5 }, ...extra })

function arm(tool: 'pattern-linear' | 'pattern-circular', c: LinearPatternChainState | CircularPatternChainState, counts: Record<string, number> = {}) {
  sketcherToolStore.__reset()
  sketcherToolStore.setState({ tool, chain: c, ...counts } as never)
}

const box = () => document.querySelector('[data-testid="sketch-pattern-box"]') as HTMLElement | null
const boxField = (id: string) => document.querySelector(`[data-testid="sketch-pattern-box-${id}"]`) as HTMLInputElement
function bottomField(label: string): HTMLInputElement {
  for (const l of document.querySelectorAll('.sketch-confirm-overlay .sketch-confirm-field')) {
    if (l.querySelector('span')?.textContent === label) return l.querySelector('input')!
  }
  throw new Error(`bottom field ${label} not found`)
}

describe('B10 pattern box helpers', () => {
  it('shows the count for a linear pattern and count + step for a circular one, once placed', () => {
    expect(patternBoxFields(lin())?.map(f => f.id)).toEqual(['count'])
    expect(patternBoxFields(circ())?.map(f => f.id)).toEqual(['count', 'stepDeg'])
    expect(patternBoxFields(lin({ vector: null }))).toBeNull()
    expect(patternBoxFields(lin({ confirmed: false }))).toBeNull()
    expect(patternBoxFields(circ({ center: null }))).toBeNull()
  })
  it('sits at a linear pattern\'s last copy and a circular pattern\'s centre', () => {
    expect(patternBoxAnchor(lin(), 4)).toEqual({ x: 45, y: 0 })
    expect(patternBoxAnchor(circ(), 4)).toEqual({ x: 5, y: 5 })
  })
  it('reads whole counts of 2 or more (with = arithmetic) and step degrees; refuses the rest', () => {
    expect(patternBoxValue('count', '5')).toBe(5)
    expect(patternBoxValue('count', '=2*3')).toBe(6)
    expect(patternBoxValue('count', '1')).toBeNull()
    expect(patternBoxValue('count', '2.5')).toBeNull()
    expect(patternBoxValue('angle', '30')).toBeCloseTo(30)
    expect(patternBoxValue('angle', 'abc')).toBeNull()
  })
})

describe('B10 box beside a placed sketch pattern', () => {
  it('is absent until the step is placed', () => {
    arm('pattern-linear', lin({ vector: null }))
    render(<SketchConfirmOverlay port={makePort()} />)
    expect(box()).toBeNull()
  })

  it('a linear pattern: beside the last copy; a typed count is the bottom bar\'s count and moves the box', () => {
    arm('pattern-linear', lin(), { linearPatternCount: 3 })
    render(<SketchConfirmOverlay port={makePort()} />)
    // last copy at (30, 0) -> screen (160, 100), plus the 16 px gap
    expect(box()!.style.transform).toBe('translate(176.0px, 116.0px)')
    expect(boxField('count').value).toBe('3')
    act(() => { fireEvent.focus(boxField('count')); fireEvent.change(boxField('count'), { target: { value: '5' } }) })
    expect(sketcherToolStore.getState().linearPatternCount).toBe(5)
    expect(bottomField('Count').value).toBe('5')
  })

  it('a circular pattern: count and step at the centre, written through the bottom bar\'s setters', () => {
    arm('pattern-circular', circ(), { circularPatternCount: 6, circularPatternAngleDeg: 60 })
    render(<SketchConfirmOverlay port={makePort()} />)
    expect(box()!.style.transform).toBe('translate(126.0px, 106.0px)')
    expect(boxField('count').value).toBe('6')
    expect(boxField('stepDeg').value).toBe('60')
    act(() => { fireEvent.change(boxField('stepDeg'), { target: { value: '45' } }) })
    expect(sketcherToolStore.getState().circularPatternAngleDeg).toBe(45)
    expect(bottomField('Step').value).toBe('45')
  })

  it('Enter applies through the overlay Apply once; Esc goes back; bad text never applies', () => {
    const apply = vi.spyOn(sketcherTools, 'overlayApply').mockImplementation(() => {})
    const esc = vi.spyOn(sketcherTools, 'escape').mockImplementation(() => true)
    arm('pattern-linear', lin(), { linearPatternCount: 3 })
    render(<SketchConfirmOverlay port={makePort()} />)
    fireEvent.change(boxField('count'), { target: { value: 'x' } })
    fireEvent.keyDown(boxField('count'), { key: 'Enter' })
    expect(apply).not.toHaveBeenCalled()
    expect(sketcherToolStore.getState().linearPatternCount).toBe(3)
    fireEvent.change(boxField('count'), { target: { value: '4' } })
    fireEvent.keyDown(boxField('count'), { key: 'Enter' })
    expect(apply).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(boxField('count'), { key: 'Escape' })
    expect(esc).toHaveBeenCalledTimes(1)
  })
})
