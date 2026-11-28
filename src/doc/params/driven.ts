// B-04 (owner ruling 11-04: B-04, then B-05, then B-06): parameters drive sizes.
//
// A feature's sizes may each be bound to a formula: `payload.expressions` maps a payload field
// name ('distance', 'radius', 'angleDeg', ...) to the formula that drives it ('h2', 'height*2+1').
// A size inside an object is named by its path ('depth.distance', 'style.diameter').
// It replaces the old single `payload.expression`, which could drive one field only (ADR-0040: no
// legacy reading). A payload with no formula carries no `expressions` key at all, so it is
// byte-identical to one written before this file existed.
//
// This is the ONE resolver. The live Model replay (useReplayExecutor) and the background replay
// (lib/cam/headlessFeatureReplay) both call `resolveDrivenPayload` before a feature node runs, so
// a formula means the same number on every route. Contract (unchanged from WO INT-4A-R1.1):
//   - a malformed formula is refused at edit time (`checkDrivenExpression`), never committed;
//   - on replay, a formula that evaluates writes its value back into the payload literal, so the
//     literal always holds the last good value;
//   - a formula that fails to evaluate (an unknown name, a division by zero) keeps the last good
//     literal and reports a warning diagnostic; the feature still builds.
import type { Diag } from '../../geom/geom-service'
import type { DagNodeSnapshot, FeatureDag } from '../dag'
import { evaluate, type ParamLookup } from './evaluator'
import { paramNodeId } from './node-id'
import { parseExpression } from './parser'
import { ParamParseError, type ParamDiag } from './types'

/** A feature payload's formulas, by payload field name. */
export type DrivenExpressions = Readonly<Record<string, string>>

/** The formulas a payload holds, with blank ones left out; undefined when it holds none. */
export function drivenExpressionsOf(payload: Readonly<Record<string, unknown>>): DrivenExpressions | undefined {
  const raw = payload.expressions
  if (raw === null || typeof raw !== 'object') return undefined
  const out: Record<string, string> = {}
  for (const [field, source] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof source === 'string' && source.trim() !== '') out[field] = source.trim()
  }
  return Object.keys(out).length === 0 ? undefined : out
}

/** The payload patch that stores `expressions`: `{ expressions }` when any formula is set, and
 *  `{}` when none is, so a payload without formulas stays byte-identical. */
export function drivenExpressionsPatch(expressions: Readonly<Record<string, string | undefined>>): { expressions?: DrivenExpressions } {
  const kept: Record<string, string> = {}
  for (const field of Object.keys(expressions).sort()) {
    const source = expressions[field]
    if (source !== undefined && source.trim() !== '') kept[field] = source.trim()
  }
  return Object.keys(kept).length === 0 ? {} : { expressions: kept }
}

/** A copy of `payload` without its `expressions` key (to rewrite it with `drivenExpressionsPatch`). */
export function withoutDrivenExpressions<T extends Readonly<Record<string, unknown>>>(payload: T): Omit<T, 'expressions'> {
  const { expressions: _expressions, ...rest } = payload
  return rest
}

/** Parameter names the formulas reference, sorted and deduped. */
export function drivenExpressionRefs(expressions: DrivenExpressions | undefined): string[] {
  if (expressions === undefined) return []
  const refs = new Set<string>()
  for (const source of Object.values(expressions)) {
    for (const ref of parseExpression(source).refs) refs.add(ref)
  }
  return [...refs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

/** The parameter node ids a feature with these formulas must also `consume`, so a parameter edit
 *  dirties it (RegenScheduler.markDirty). */
export function drivenExpressionParamConsumes(expressions: DrivenExpressions | undefined): string[] {
  return drivenExpressionRefs(expressions).map(paramNodeId)
}

/** Parameter values read off the dag's parameter nodes. */
export function dagParamLookup(dag: Pick<FeatureDag, 'getNode'>): ParamLookup {
  return (name) => {
    const producer = dag.getNode(paramNodeId(name))
    if (producer === undefined || producer.kind !== 'parameter') return { ok: false }
    const value = (producer.payload as { value?: unknown }).value
    return typeof value === 'number' ? { ok: true, value } : { ok: false }
  }
}

export type DrivenCheck =
  | { ok: true; value: number; source: string }
  | { ok: false; diag: ParamDiag }

/** Edit-time check of what the operator typed: it parses and evaluates against `lookup` now. A
 *  failure is returned (never thrown) so the field can say why and keep the text. */
export function checkDrivenExpression(source: string, lookup: ParamLookup): DrivenCheck {
  const trimmed = source.trim()
  let ast
  try {
    ast = parseExpression(trimmed).ast
  } catch (e) {
    if (e instanceof ParamParseError) return { ok: false, diag: e.diagnostic }
    throw e
  }
  const result = evaluate(ast, lookup)
  return result.ok ? { ok: true, value: result.value, source: trimmed } : { ok: false, diag: result.diag }
}

function drivenDiag(nodeId: string, field: string, diag: ParamDiag): Diag {
  return { code: 'KERNEL_OP_FAILED', severity: 'warning', params: { id: nodeId, field, paramCode: diag.code, ...diag.params } }
}

export interface DrivenFieldResult {
  value: number
  /** Present only when the formula FAILED to evaluate this pass; `value` is then the retained
   *  last good number, never 0, NaN or dropped. */
  diag?: Diag
}

function evaluateField(lookup: ParamLookup, nodeId: string, field: string, source: string, literal: number): DrivenFieldResult {
  let ast
  try {
    ast = parseExpression(source).ast
  } catch (e) {
    if (e instanceof ParamParseError) return { value: literal, diag: drivenDiag(nodeId, field, e.diagnostic) }
    throw e
  }
  const result = evaluate(ast, lookup)
  return result.ok ? { value: result.value } : { value: literal, diag: drivenDiag(nodeId, field, result.diag) }
}

function readPath(payload: Readonly<Record<string, unknown>>, path: string): unknown {
  let at: unknown = payload
  for (const key of path.split('.')) {
    if (at === null || typeof at !== 'object') return undefined
    at = (at as Record<string, unknown>)[key]
  }
  return at
}

/** `payload` with the number at `path` set to `value` (copies along the path); undefined when the
 *  path does not lead into an object (the field is not in use, a through-all hole's depth). */
function writePath(payload: Readonly<Record<string, unknown>>, path: string, value: number): Record<string, unknown> | undefined {
  const [head, ...rest] = path.split('.')
  if (rest.length === 0) return { ...payload, [head]: value }
  const child = payload[head]
  if (child === null || typeof child !== 'object' || Array.isArray(child)) return undefined
  const next = writePath(child as Record<string, unknown>, rest.join('.'), value)
  return next === undefined ? undefined : { ...payload, [head]: next }
}

export interface DrivenPayloadResult {
  /** The node with every driven field replaced by its value this pass (the same object when the
   *  payload has no formulas). */
  node: DagNodeSnapshot
  diagnostics: Diag[]
}

/**
 * Evaluates every formula of a feature node against the dag's CURRENT parameter values, writes
 * the values back into the node's payload literals, and returns the node as the op must build
 * it. A node without formulas is returned untouched and nothing is written.
 */
export function resolveDrivenPayload(dag: FeatureDag, node: DagNodeSnapshot): DrivenPayloadResult {
  const expressions = drivenExpressionsOf(node.payload)
  if (expressions === undefined) return { node, diagnostics: [] }
  const lookup = dagParamLookup(dag)
  const diagnostics: Diag[] = []
  let payload: Record<string, unknown> = node.payload
  for (const field of Object.keys(expressions).sort()) {
    const current = readPath(payload, field)
    const literal = typeof current === 'number' ? current : 0
    const driven = evaluateField(lookup, node.id, field, expressions[field], literal)
    if (driven.diag !== undefined) diagnostics.push(driven.diag)
    if (driven.value !== current) payload = writePath(payload, field, driven.value) ?? payload
  }
  if (payload === node.payload) return { node, diagnostics }
  dag.setPayload(node.id, payload)
  return { node: { ...node, payload }, diagnostics }
}

/** One field of `resolveDrivenPayload`, for a caller that needs a single size (the Extrude pattern
 *  recipe). Same contract. */
export function resolveDrivenField(dag: FeatureDag, node: DagNodeSnapshot, field: string): DrivenFieldResult {
  const payload = node.payload
  const literal = readPath(payload, field) as number
  const source = drivenExpressionsOf(payload)?.[field]
  if (source === undefined) return { value: literal }
  const driven = evaluateField(dagParamLookup(dag), node.id, field, source, literal)
  if (driven.diag === undefined && driven.value !== literal) {
    const next = writePath(payload, field, driven.value)
    if (next !== undefined) dag.setPayload(node.id, next)
  }
  return driven
}
