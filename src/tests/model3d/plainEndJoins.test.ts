// One part editor (11-02): where two line or arc ends meet, the new UI draws the coincident as one
// plain dot, not a badge. Display only: the constraints stay as they are, other coincidences keep
// their badges, and the old sketcher's default is unchanged.
import { describe, it, expect } from 'vitest'
import type { Sketch } from '../../lib/sketch/types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const layer = await import('../../lib/sketch/sketcher/sketchLayer')

const { sketchSessionStore } = await import('../../components/model3d/workbench/sketchSessionStore')

const sketch = {
  id: 's', layers: [], currentLayerId: 'l', solveStatus: null, dimensions: [],
  entities: [
    { id: 'L1', kind: 'line', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
    { id: 'L2', kind: 'line', start: { x: 10, y: 0 }, end: { x: 10, y: 10 } },
    { id: 'A1', kind: 'arc', center: { x: 0, y: 5 }, radius: 5, startAngle: 0, endAngle: 90 },
    { id: 'P1', kind: 'point', position: { x: 5, y: 0 } },
    { id: 'C1', kind: 'circle', center: { x: 0, y: 5 }, radius: 2 },
  ],
  constraints: [
    { id: 'lineLine', kind: 'coincident', a: { entityId: 'L1', site: 'end' }, b: { entityId: 'L2', site: 'start' } },
    { id: 'lineArc', kind: 'coincident', a: { entityId: 'L2', site: 'end' }, b: { entityId: 'A1', site: 'start' } },
    { id: 'pointLine', kind: 'coincident', a: { entityId: 'P1', site: 'self' }, b: { entityId: 'L1', site: 'start' } },
    { id: 'centres', kind: 'coincident', a: { entityId: 'C1', site: 'center' }, b: { entityId: 'A1', site: 'center' } },
    { id: 'notCoincident', kind: 'horizontal', entity: 'L1' },
  ],
} as unknown as Sketch


describe('plain end joins', () => {
  it('names only the joins of two path ends (line or arc start and end)', () => {
    expect(typeof layer.isLineEndJoin).toBe('function')
    const joins = sketch.constraints.filter(c => layer.isLineEndJoin(sketch, c)).map(c => c.id)
    expect(joins).toEqual(['lineLine', 'lineArc'])
  })

  it('uses plain joins in the sole New UI part editor', () => {


    expect(sketchSessionStore.getViewState().plainEndJoins).toBe(true)
  })
})
