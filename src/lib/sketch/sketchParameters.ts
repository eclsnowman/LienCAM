// B-04 slice 2: named sketch dimensions. A driving dimension whose value is a formula that names a
// part parameter ("=w", "=w*2 + 3") is re-solved during replay when the parameter changes.
//
// Architect ruling on #474 (B, re-solve during replay): ONE re-solve function, used by the live and
// the headless replay; cached by (sketch, parameter values); a sketch with no named dimension never
// enters the solver; a parameter edit pre-solves and refuses by name before it applies.
//
// This module is the pure core: no dag, no wrapper, no frame. The solve is handed in, so both
// replays pass the same anchored planegcs solve (components/model3d/workbench/sketchParameters.ts)
// and get the same entities from the same input.
import { evaluate, type ParamLookup } from '../../doc/params/evaluator'
import { paramNodeId, isParamNodeId } from '../../doc/params/node-id'
import { parseExpression } from '../../doc/params/parser'
import { ParamParseError, type ParamDiag } from '../../doc/params/types'
import type { Sketch, SketchDimension } from './types'

/** The formula of a dimension without its leading "=", or undefined for a plain number. */
export function dimensionFormula(dim: Pick<SketchDimension, 'expression'>): string | undefined {
  const raw = dim.expression?.trim()
  if (raw === undefined || !raw.startsWith('=')) return undefined
  const source = raw.slice(1).trim()
  return source === '' ? undefined : source
}

type Parsed = ReturnType<typeof parseExpression> | { error: ParamDiag }
const parsedFormulas = new Map<string, Parsed>()

/** parseExpression, remembered per formula text (a replay reads the same few formulas every pass). */
function parsedFormula(source: string): Parsed {
  const known = parsedFormulas.get(source)
  if (known !== undefined) return known
  let parsed: Parsed
  try {
    parsed = parseExpression(source)
  } catch (err) {
    if (!(err instanceof ParamParseError)) throw err
    parsed = { error: err.diagnostic }
  }
  if (parsedFormulas.size >= 512) parsedFormulas.clear()
  parsedFormulas.set(source, parsed)
  return parsed
}

/** The parameter names a dimension's formula uses (sorted), or [] for a number or plain
 *  arithmetic. An unreadable formula names nothing: it was refused when it was typed. */
export function dimensionParamRefs(dim: Pick<SketchDimension, 'expression'>): string[] {
  const source = dimensionFormula(dim)
  if (source === undefined) return []
  const parsed = parsedFormula(source)
  return 'error' in parsed ? [] : parsed.refs
}

/** A named dimension: driving, with a formula that uses at least one parameter. */
export function isNamedDimension(dim: SketchDimension): boolean {
  return dim.driving && dimensionParamRefs(dim).length > 0
}

/** Every parameter name the sketch's driving dimensions use, sorted and de-duplicated. */
export function sketchParamRefs(sketch: Pick<Sketch, 'dimensions'>): string[] {
  const refs = new Set<string>()
  for (const dim of sketch.dimensions ?? []) {
    if (!dim.driving) continue
    for (const ref of dimensionParamRefs(dim)) refs.add(ref)
  }
  return [...refs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

/** How many dimensions of `sketch` use parameter `name` (the "Used by N" count). */
export function sketchDimensionsUsing(sketch: Pick<Sketch, 'dimensions'>, name: string): number {
  let n = 0
  for (const dim of sketch.dimensions ?? []) if (dim.driving && dimensionParamRefs(dim).includes(name)) n++
  return n
}

/** A sketch node's consumes with the parameters its dimensions name: every non-parameter consume
 *  kept in order, then the named parameters that exist. A sketch with no named dimension and no
 *  parameter consume gets its own array back, so its node is untouched. */
export function sketchParamConsumes(
  consumes: readonly string[],
  sketch: Pick<Sketch, 'dimensions'>,
  exists: (nodeId: string) => boolean,
): readonly string[] {
  const named = sketchParamRefs(sketch).map(paramNodeId).filter(exists)
  if (named.length === 0 && !consumes.some(isParamNodeId)) return consumes
  return [...consumes.filter((id) => !isParamNodeId(id)), ...named]
}

/** Angle dimensions hold radians; a formula gives degrees (the Parameters table's convention). */
export function isAngleDimension(dim: Pick<SketchDimension, 'kind'>): boolean {
  return dim.kind === 'angle' || dim.kind === 'angle3'
}

/** The value a named dimension's formula gives now, in the dimension's own unit. */
export function evaluateNamedDimension(
  dim: SketchDimension,
  lookup: ParamLookup,
): { ok: true; value: number } | { ok: false; diag: ParamDiag } {
  const source = dimensionFormula(dim)
  if (source === undefined) return { ok: true, value: dim.value }
  const parsed = parsedFormula(source)
  if ('error' in parsed) return { ok: false, diag: parsed.error }
  const result = evaluate(parsed.ast, lookup)
  if (!result.ok) return result
  return { ok: true, value: isAngleDimension(dim) ? (result.value * Math.PI) / 180 : result.value }
}

/** A solve of a whole sketch: the same function for both replays (see the module note). */
export type SketchParamSolve = (sketch: Sketch) => { ok: true; sketch: Sketch } | { ok: false; message: string }

export type SketchParamResolution =
  /** No named dimension: the sketch never went near the solver. */
  | { kind: 'none' }
  /** Every named dimension already holds its formula's value: nothing re-solved. */
  | { kind: 'same' }
  /** Re-solved (or taken from the cache) to the new values. */
  | { kind: 'solved'; sketch: Sketch; cached: boolean }
  /** A formula could not be worked out (a parameter was removed): the sketch keeps its last shape. */
  | { kind: 'formula'; dimensionId: string; diag: ParamDiag }
  /** The new values make the sketch impossible: the solver's own sentence. */
  | { kind: 'impossible'; dimensionIds: string[]; message: string }

/**
 * A small cache of solved sketches, keyed by the exact sketch handed in and the values asked for.
 * Each solve also records the way back (solved sketch + old values -> the original), so undoing a
 * parameter edit returns the original sketch bit for bit instead of re-solving from the new shape.
 */
export class SketchSolveCache {
  private readonly entries = new Map<string, Sketch>()
  private readonly limit: number
  constructor(limit = 64) {
    this.limit = limit
  }

  get(sketch: Sketch, values: string): Sketch | undefined {
    return this.entries.get(cacheKey(sketch, values))
  }

  set(sketch: Sketch, values: string, solved: Sketch): void {
    const key = cacheKey(sketch, values)
    this.entries.delete(key)
    this.entries.set(key, solved)
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value as string
      this.entries.delete(oldest)
    }
  }

  get size(): number {
    return this.entries.size
  }

  clear(): void {
    this.entries.clear()
  }
}

/** The process-wide cache both replays share. */
export const sketchSolveCache = new SketchSolveCache()

function cacheKey(sketch: Sketch, values: string): string {
  return `${hashText(JSON.stringify(sketch))}|${values}`
}

/** FNV-1a 64 bit (two 32 bit halves), hex. Collisions only cost a cache miss check below. */
function hashText(text: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0
  }
  return `${h1.toString(16)}${h2.toString(16)}${text.length.toString(16)}`
}

function valuesKey(dims: readonly SketchDimension[]): string {
  return dims.map((d) => `${d.id}=${d.value}`).join(';')
}

/**
 * THE re-solve. Works out every named dimension's formula against `lookup`; when a value moved, it
 * solves the sketch with the new values through `solve` (or takes the cached result). Pure apart from
 * the cache. Deterministic: the same sketch and values always give the same sketch.
 */
export function resolveSketchParameters(
  sketch: Sketch,
  lookup: ParamLookup,
  solve: SketchParamSolve,
  cache: SketchSolveCache | null = sketchSolveCache,
): SketchParamResolution {
  const dims = sketch.dimensions ?? []
  const named = dims.filter(isNamedDimension)
  if (named.length === 0) return { kind: 'none' }

  const next = new Map<string, number>()
  for (const dim of named) {
    const result = evaluateNamedDimension(dim, lookup)
    if (!result.ok) return { kind: 'formula', dimensionId: dim.id, diag: result.diag }
    if (result.value !== dim.value) next.set(dim.id, result.value)
  }
  if (next.size === 0) return { kind: 'same' }

  const target = dims.map((d) => (next.has(d.id) ? { ...d, value: next.get(d.id) as number } : d))
  const targetKey = valuesKey(target.filter(isNamedDimension))
  const hit = cache?.get(sketch, targetKey)
  if (hit !== undefined) return { kind: 'solved', sketch: hit, cached: true }

  const outcome = solve({ ...sketch, dimensions: target })
  if (!outcome.ok) return { kind: 'impossible', dimensionIds: [...next.keys()], message: outcome.message }
  if (cache !== null) {
    cache.set(sketch, targetKey, outcome.sketch)
    // The way back: the solved sketch asked for the old values is the sketch we started from.
    cache.set(outcome.sketch, valuesKey(named), sketch)
  }
  return { kind: 'solved', sketch: outcome.sketch, cached: false }
}
