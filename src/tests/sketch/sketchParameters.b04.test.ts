// B-04 slice 2 (Architect ruling B on #474): named sketch dimensions re-solve during replay.
// - ONE re-solve, used by the live and the headless replay: two separate solver instances give
//   bit-identical entities from the same sketch and values.
// - Cached by (sketch, values): an unchanged parameter never re-solves, and undoing an edit gives the
//   original sketch back bit for bit.
// - A sketch with no named dimension never enters the solver and is returned untouched.
// - A parameter edit pre-solves and refuses by name before it applies.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { GcsWrapper } from '@salusoft89/planegcs'
import { createGcsWrapper } from '../../lib/planegcs/planegcsLoader'
import {
  SketchSolveCache,
  resolveSketchParameters,
  sketchDimensionsUsing,
  sketchParamConsumes,
  sketchParamRefs,
  type SketchParamSolve,
} from '../../lib/sketch/sketchParameters'
import { resolveDimInput } from '../../lib/sketch/dimExpr'
import { solveSketchOnWrapper } from '../../lib/sketch/solver/gcsMapping'
import type { ParamLookup } from '../../doc/params/evaluator'
import type { PointRef, Sketch, SketchDimension, SketchEntity } from '../../lib/sketch/types'

function line(id: string, x1: number, y1: number, x2: number, y2: number): SketchEntity {
  return { id, kind: 'line', construction: false, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } }
}
const ref = (entityId: string, site: PointRef['site']): PointRef => ({ entityId, site })

/** A 40 x 20 rectangle, corner fixed, width named `widthExpr` (or a plain number). */
function rectangle(widthExpr?: string, heightExpr?: string): Sketch {
  const dims: SketchDimension[] = [
    { id: 'dw', kind: 'distance', driving: true, value: 40, a: ref('b', 'start'), b: ref('b', 'end'), ...(widthExpr ? { expression: widthExpr } : {}) },
    { id: 'dh', kind: 'distance', driving: true, value: 20, a: ref('r', 'start'), b: ref('r', 'end'), ...(heightExpr ? { expression: heightExpr } : {}) },
  ]
  return {
    id: 'sk',
    layers: [{ id: 'layer', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
    currentLayerId: 'layer',
    entities: [line('b', 0, 0, 40, 0), line('r', 40, 0, 40, 20), line('t', 40, 20, 0, 20), line('l', 0, 20, 0, 0)],
    constraints: [
      { id: 'c1', kind: 'coincident', a: ref('b', 'end'), b: ref('r', 'start') },
      { id: 'c2', kind: 'coincident', a: ref('r', 'end'), b: ref('t', 'start') },
      { id: 'c3', kind: 'coincident', a: ref('t', 'end'), b: ref('l', 'start') },
      { id: 'c4', kind: 'coincident', a: ref('l', 'end'), b: ref('b', 'start') },
      { id: 'h1', kind: 'horizontal', line: 'b' },
      { id: 'h2', kind: 'horizontal', line: 't' },
      { id: 'v1', kind: 'vertical', line: 'r' },
      { id: 'v2', kind: 'vertical', line: 'l' },
      { id: 'f', kind: 'fix', point: ref('b', 'start') },
    ],
    dimensions: dims,
    solveStatus: null,
  }
}

function lookupOf(values: Record<string, number>): ParamLookup {
  return (name) => (name in values ? { ok: true, value: values[name] } : { ok: false })
}

function solverOn(wrapper: GcsWrapper): SketchParamSolve {
  return (sketch) => {
    const out = solveSketchOnWrapper(wrapper, sketch)
    return out.ok ? { ok: true, sketch: { ...sketch, entities: out.entities, solveStatus: out.status } } : { ok: false, message: out.message }
  }
}

const widthOf = (sketch: Sketch): number => {
  const b = sketch.entities.find((e) => e.id === 'b') as Extract<SketchEntity, { kind: 'line' }>
  return Math.hypot(b.end.x - b.start.x, b.end.y - b.start.y)
}

let wrapperA: GcsWrapper
let wrapperB: GcsWrapper
beforeAll(async () => {
  wrapperA = await createGcsWrapper()
  wrapperB = await createGcsWrapper()
})

describe('B-04 slice 2: named sketch dimensions', () => {
  it('a sketch with no named dimension never enters the solver and is left untouched', () => {
    const plain = rectangle()
    const arithmetic = rectangle('=20*2')
    const before = JSON.stringify(plain)
    const solve = vi.fn<SketchParamSolve>()
    expect(resolveSketchParameters(plain, lookupOf({ w: 60 }), solve, new SketchSolveCache())).toEqual({ kind: 'none' })
    expect(resolveSketchParameters(arithmetic, lookupOf({ w: 60 }), solve, new SketchSolveCache())).toEqual({ kind: 'none' })
    expect(solve).not.toHaveBeenCalled()
    expect(JSON.stringify(plain)).toBe(before)
    expect(sketchParamRefs(plain)).toEqual([])
    const consumes = ['plane:XY']
    expect(sketchParamConsumes(consumes, plain, () => true)).toBe(consumes)
  })

  it('an unchanged parameter does not re-solve', () => {
    const solve = vi.fn<SketchParamSolve>()
    expect(resolveSketchParameters(rectangle('=w'), lookupOf({ w: 40 }), solve, new SketchSolveCache())).toEqual({ kind: 'same' })
    expect(solve).not.toHaveBeenCalled()
  })

  it('a parameter edit re-solves the sketch to the new size', () => {
    const result = resolveSketchParameters(rectangle('=w', '=w/2'), lookupOf({ w: 60 }), solverOn(wrapperA), new SketchSolveCache())
    expect(result.kind).toBe('solved')
    if (result.kind !== 'solved') return
    expect(widthOf(result.sketch)).toBeCloseTo(60, 6)
    expect(result.sketch.dimensions.map((d) => d.value)).toEqual([60, 30])
    expect(sketchParamRefs(result.sketch)).toEqual(['w'])
    expect(sketchDimensionsUsing(result.sketch, 'w')).toBe(2)
  })

  it('live and headless solves give bit-identical entities (two solver instances, no cache)', () => {
    const a = resolveSketchParameters(rectangle('=w'), lookupOf({ w: 23.58 }), solverOn(wrapperA), null)
    const b = resolveSketchParameters(rectangle('=w'), lookupOf({ w: 23.58 }), solverOn(wrapperB), null)
    expect(a.kind).toBe('solved')
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })

  it('the cache answers a repeat and gives the original sketch back on undo, bit for bit', () => {
    const cache = new SketchSolveCache()
    const original = rectangle('=w')
    const solve = vi.fn<SketchParamSolve>(solverOn(wrapperA))
    const forward = resolveSketchParameters(original, lookupOf({ w: 55 }), solve, cache)
    expect(forward.kind).toBe('solved')
    if (forward.kind !== 'solved') return
    expect(solve).toHaveBeenCalledTimes(1)
    const again = resolveSketchParameters(original, lookupOf({ w: 55 }), solve, cache)
    expect(again).toMatchObject({ kind: 'solved', cached: true })
    const back = resolveSketchParameters(forward.sketch, lookupOf({ w: 40 }), solve, cache)
    expect(back).toMatchObject({ kind: 'solved', cached: true })
    if (back.kind !== 'solved') return
    expect(JSON.stringify(back.sketch)).toBe(JSON.stringify(original))
    expect(solve).toHaveBeenCalledTimes(1)
  })

  it('values the sketch cannot take are refused with the solver reason, and nothing is solved in', () => {
    // The far corner is fixed too, so the width cannot move: w = 60 contradicts it.
    const pinned = rectangle('=w')
    pinned.constraints.push({ id: 'f2', kind: 'fix', point: ref('t', 'start') })
    const result = resolveSketchParameters(pinned, lookupOf({ w: 60 }), solverOn(wrapperA), new SketchSolveCache())
    expect(result.kind).toBe('impossible')
    if (result.kind !== 'impossible') return
    expect(result.dimensionIds).toEqual(['dw'])
    expect(result.message.length).toBeGreaterThan(0)
  })

  it('a removed parameter keeps the last shape and names the parameter', () => {
    const result = resolveSketchParameters(rectangle('=w'), lookupOf({}), solverOn(wrapperA), new SketchSolveCache())
    expect(result).toMatchObject({ kind: 'formula', dimensionId: 'dw' })
  })

  it('the Model sketcher takes a bare name as a formula; CAM keeps names out', () => {
    const named = resolveDimInput('w', false, 'mm', lookupOf({ w: 23.58 }))
    expect(named).toEqual({ ok: true, mm: 23.58, expression: '=w' })
    const unknown = resolveDimInput('q*2', false, 'mm', lookupOf({ w: 1 }))
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.message).toContain('"q" is not a parameter of this part')
    expect(resolveDimInput('w', false, 'mm').ok).toBe(false)
    expect(resolveDimInput('12.5', false, 'mm', lookupOf({ w: 1 }))).toEqual({ ok: true, mm: 12.5 })
  })

  it('a sketch consumes exactly the parameters its dimensions name', () => {
    const sketch = rectangle('=w', '=h + w/4')
    expect(sketchParamConsumes(['plane:XY'], sketch, () => true)).toEqual(['plane:XY', 'param:h', 'param:w'])
    expect(sketchParamConsumes(['plane:XY', 'param:old'], rectangle(), () => true)).toEqual(['plane:XY'])
    expect(sketchParamConsumes(['plane:XY'], sketch, (id) => id === 'param:w')).toEqual(['plane:XY', 'param:w'])
  })
})
