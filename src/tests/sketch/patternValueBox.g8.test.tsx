// @vitest-environment jsdom
//
// G8 (edit-in-view audit): the B10 pattern box for a PATH pattern too, once its path is picked:
// its count, plus its spacing when the spacing is fixed. Same store values as the bottom overlay.
// Enter applies through the overlay Apply.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import type { Sketch } from '../../lib/sketch/types'
import type { SketcherOverlaysPort, SketcherOverlaySurface } from '../../lib/sketch/sketcher'
import { patternBoxAnchor, patternBoxFields, patternBoxValue } from '../../lib/sketch/sketcher/overlays/patternBox'
import type { PathPatternChainState } from '../../lib/sketch/tools/patternTools'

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


const pathLine = { id: 'p1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 40, y: 0 } } as const
const path = (extra: Partial<PathPatternChainState> = {}): PathPatternChainState => ({
  kind: 'pathpat', ids: ['e1'], confirmed: true,
  path: { kind: 'chain', steps: [{ entity: pathLine as never, forward: true }], closed: false },
  count: 5, spacingMode: 'equal', fixedSpacing: 5, followTangent: false, ...extra,
})
function arm(c: PathPatternChainState) {
  sketcherToolStore.__reset()
  sketcherToolStore.setState({ tool: 'pattern-path', chain: c } as never)
}
const box = () => document.querySelector('[data-testid="sketch-pattern-box"]') as HTMLElement | null
const boxField = (id: string) => document.querySelector(`[data-testid="sketch-pattern-box-${id}"]`) as HTMLInputElement
const chain = () => sketcherToolStore.getState().chain as PathPatternChainState

describe('G8 path pattern box helpers', () => {
  it('shows the count once the path is picked, plus the spacing when it is fixed', () => {
    expect(patternBoxFields(path())?.map(f => f.id)).toEqual(['count'])
    expect(patternBoxFields(path({ spacingMode: 'fixed' }))?.map(f => f.id)).toEqual(['count', 'spacing'])
    expect(patternBoxFields(path({ path: null }))).toBeNull()
    expect(patternBoxFields(path({ confirmed: false }))).toBeNull()
  })
  it('sits at the last copy on the path', () => {
    expect(patternBoxAnchor(path(), 0)).toEqual({ x: 40, y: 0 })
    const fixed = patternBoxAnchor(path({ spacingMode: 'fixed', count: 3 }), 0)!
    expect(fixed.x).toBeCloseTo(10, 9)
  })
  it('reads a spacing in the display units; refuses zero and text', () => {
    expect(patternBoxValue('length', '7.5')).toBeCloseTo(7.5)
    expect(patternBoxValue('length', '1', 'inch')).toBeCloseTo(25.4)
    expect(patternBoxValue('length', '0')).toBeNull()
    expect(patternBoxValue('length', 'abc')).toBeNull()
  })
})

describe('G8 box beside a path pattern', () => {
  it('is absent until the path is picked', () => {
    arm(path({ path: null }))
    render(<SketchConfirmOverlay port={makePort()} />)
    expect(box()).toBeNull()
  })

  it('equal spacing: the count at the last copy, written to the pattern', () => {
    arm(path())
    render(<SketchConfirmOverlay port={makePort()} />)
    // last copy at (40, 0) -> screen (180, 100), plus the 16 px gap
    expect(box()!.style.transform).toBe('translate(196.0px, 116.0px)')
    expect(boxField('count').value).toBe('5')
    expect(boxField('spacing')).toBeNull()
    act(() => { fireEvent.focus(boxField('count')); fireEvent.change(boxField('count'), { target: { value: '7' } }) })
    expect(chain().count).toBe(7)
  })

  it('fixed spacing: count and spacing, and Enter applies once', () => {
    const apply = vi.spyOn(sketcherTools, 'overlayApply').mockImplementation(() => {})
    arm(path({ spacingMode: 'fixed', count: 3, fixedSpacing: 5 }))
    render(<SketchConfirmOverlay port={makePort()} />)
    expect(boxField('spacing').value).toBe('5')
    act(() => { fireEvent.change(boxField('spacing'), { target: { value: '8' } }) })
    expect(chain().fixedSpacing).toBe(8)
    fireEvent.keyDown(boxField('spacing'), { key: 'Enter' })
    expect(apply).toHaveBeenCalledTimes(1)
  })
})
