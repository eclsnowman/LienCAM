// B-04 slice 2: the ONE sketch re-solve both replays run on a package sketch node before its profile
// is read (live: useSketchOutlinesAndInspect.recomputeSketchProfileInDag; headless:
// lib/cam/modelBodyHoleRecognition.recomputePackageSketchProfile), and the pre-solve a parameter edit
// runs before it applies (ParameterTable.setEditGuard, installed by the Model page).
//
// The pure core is lib/sketch/sketchParameters.ts. This file adds what a node needs: the plane's
// origin anchors (a dimension may measure from the origin or an axis), the planegcs wrapper, the dag
// write, and the operator's sentence when the values make the sketch impossible.
import type { GcsWrapper } from '@salusoft89/planegcs'
import { textFor } from '../../../i18n'
import { dagParamLookup, evaluate, paramNodeId, type FeatureDag, type ParamAst, type ParamLookup } from '../../../doc'
import type { Diag } from '../../../geom/geom-service'
import type { Sketch } from '../../../lib/sketch/sketcher'
import {
  dimensionParamRefs,
  isNamedDimension,
  resolveSketchParameters,
  sketchParamConsumes,
  sketchParamRefs,
  sketchSolveCache,
  type SketchParamSolve,
  type SketchSolveCache,
} from '../../../lib/sketch/sketchParameters'
import { solveSketchOnWrapper } from '../../../lib/sketch/solver/gcsMapping'
import { remeasureReferenceDimensions } from '../../../lib/sketch/tools/dimTool'
import type { PlaneFrame } from '../../../sketch3d/planeMath'
import { featureLabel } from '../bodyLineage'
import { injectWorkbenchOrigin, stripWorkbenchOrigin } from './workbenchOriginAnchor'

const text = textFor('sketch-and-model-workbench')

/** The anchored solve: inject the plane's origin and axes, solve, strip them again. The same round
 *  trip a live sketch edit makes (workbenchSketchDocumentPort.solveRelinkedSketch). */
export function anchoredSketchSolve(wrapper: GcsWrapper, frame: PlaneFrame): SketchParamSolve {
  return (sketch: Sketch) => {
    const injected = injectWorkbenchOrigin(sketch, frame)
    let outcome
    try {
      outcome = solveSketchOnWrapper(wrapper, injected)
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
    if (!outcome.ok) return { ok: false, message: outcome.message }
    return {
      ok: true,
      sketch: stripWorkbenchOrigin({
        ...injected,
        entities: outcome.entities,
        dimensions: remeasureReferenceDimensions(outcome.entities, injected.dimensions, injected.constraints),
        solveStatus: outcome.status,
      }),
    }
  }
}

function formatValue(value: number): string {
  return String(Math.round(value * 1e4) / 1e4)
}

/** "w = 5, h = 2 makes Sketch 2 impossible: <the solver's reason>". */
export function impossibleSketchSentence(values: ReadonlyArray<readonly [string, number]>, sketchLabel: string, reason: string): string {
  const named = values.map(([name, value]) => `${name} = ${formatValue(value)}`).join(', ')
  return text('sketchParameters.impossible', { values: named, sketch: sketchLabel, reason: reason.replace(/\.$/, '') })
}

export type SketchNodeParameterOutcome =
  | { ok: true; changed: boolean; diagnostics: Diag[] }
  | { ok: false; diagnostics: Diag[] }

/**
 * Re-solve a package sketch node's named dimensions against the dag's parameter values (or `lookup`),
 * writing the solved sketch back when it moved. A sketch with no named dimension returns at once
 * without touching the node or the solver.
 */
export function resolveSketchNodeParameters(
  dag: FeatureDag,
  nodeId: string,
  frame: PlaneFrame,
  wrapper: GcsWrapper | null,
  options: { lookup?: ParamLookup; cache?: SketchSolveCache | null } = {},
): SketchNodeParameterOutcome {
  const node = dag.getNode(nodeId)
  const sketch = (node?.payload as { sketch?: Sketch } | undefined)?.sketch
  if (node === undefined || sketch === undefined || sketch === null) return { ok: true, changed: false, diagnostics: [] }
  if (!(sketch.dimensions ?? []).some(isNamedDimension)) return { ok: true, changed: false, diagnostics: [] }

  const lookup = options.lookup ?? dagParamLookup(dag)
  const warn = (reason: string): SketchNodeParameterOutcome => ({
    ok: true, changed: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'warning', params: { id: nodeId, reason } }],
  })
  // No solver yet: the sketch keeps its last solved shape and says so (it is re-solved once the
  // solver is up, on the next replay).
  const solve: SketchParamSolve = wrapper === null
    ? () => ({ ok: false, message: text('sketchParameters.solverNotReady') })
    : anchoredSketchSolve(wrapper, frame)
  const result = resolveSketchParameters(sketch, lookup, solve, options.cache === undefined ? sketchSolveCache : options.cache)
  switch (result.kind) {
    case 'none':
    case 'same':
      return { ok: true, changed: false, diagnostics: [] }
    case 'formula':
      return warn(text('sketchParameters.formulaFailed', { sketch: featureLabel(dag, nodeId), name: String(result.diag.params.name ?? '') }))
    case 'impossible': {
      if (wrapper === null) return warn(result.message)
      const names = new Set<string>()
      for (const dim of sketch.dimensions) if (result.dimensionIds.includes(dim.id)) for (const ref of dimensionParamRefs(dim)) names.add(ref)
      const values = [...names].sort().flatMap((name) => {
        const found = lookup(name)
        return found.ok ? [[name, found.value] as const] : []
      })
      const reason = impossibleSketchSentence(values, featureLabel(dag, nodeId), result.message)
      return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { id: nodeId, reason } }] }
    }
    case 'solved':
      dag.setPayload(nodeId, { ...node.payload, sketch: result.sketch })
      return { ok: true, changed: true, diagnostics: [] }
  }
}

/**
 * The parameter values after `name` takes `ast`, without touching the dag: every other parameter is
 * worked out again from its own formula, so a parameter that uses `name` moves with it.
 */
export function projectedParamLookup(dag: FeatureDag, name: string, ast: ParamAst): ParamLookup {
  const memo = new Map<string, number | undefined>()
  const visiting = new Set<string>()
  const valueOf = (n: string): number | undefined => {
    if (memo.has(n)) return memo.get(n)
    const node = dag.getNode(paramNodeId(n))
    const stored = node?.kind === 'parameter' ? (node.payload as { ast?: ParamAst; value?: unknown }) : undefined
    const own = n === name ? ast : stored?.ast
    if (own === undefined || visiting.has(n)) {
      memo.set(n, undefined)
      return undefined
    }
    visiting.add(n)
    const result = evaluate(own, (ref) => {
      const v = valueOf(ref)
      return v === undefined ? { ok: false } : { ok: true, value: v }
    })
    visiting.delete(n)
    const value = result.ok ? result.value : typeof stored?.value === 'number' ? stored.value : undefined
    memo.set(n, value)
    return value
  }
  return (n) => {
    const v = valueOf(n)
    return v === undefined ? { ok: false } : { ok: true, value: v }
  }
}

/**
 * The pre-solve a parameter edit runs before it applies: every package sketch whose dimensions use
 * a parameter that moves is solved with the new values. The first one that cannot be solved refuses
 * the edit by name; nothing is written. `frameOf` gives a sketch node's plane (undefined skips it:
 * its replay refuses on the plane, not on the values).
 */
export function presolveParameterEdit(
  dag: FeatureDag,
  name: string,
  ast: ParamAst,
  wrapper: GcsWrapper | null,
  frameOf: (sketchNodeId: string) => PlaneFrame | undefined,
): string | null {
  if (wrapper === null) return null
  const lookup = projectedParamLookup(dag, name, ast)
  for (const id of dag.nodeIds()) {
    const node = dag.getNode(id)
    if (node === undefined || node.kind !== 'sketch') continue
    if (dag.isEffectivelySuppressed(id) || dag.isRolledBack(id)) continue
    const sketch = (node.payload as { sketch?: Sketch }).sketch
    if (sketch === undefined || sketch === null || sketchParamRefs(sketch).length === 0) continue
    const frame = frameOf(id)
    if (frame === undefined) continue
    const result = resolveSketchParameters(sketch, lookup, anchoredSketchSolve(wrapper, frame), sketchSolveCache)
    if (result.kind !== 'impossible') continue
    const names = new Set<string>([name])
    const values = [...names].flatMap((n) => {
      const found = lookup(n)
      return found.ok ? [[n, found.value] as const] : []
    })
    return impossibleSketchSentence(values, featureLabel(dag, id), result.message)
  }
  return null
}

/**
 * Make a sketch node consume exactly the parameters its dimensions name, so a parameter edit reaches
 * it through the ordinary dirty closure. Returns the change for the undo step, or null when the
 * consumes already match (a sketch with no named dimension is never touched).
 */
export function applySketchParamConsumes(
  dag: FeatureDag,
  nodeId: string,
  sketch: Sketch,
): { before: readonly string[]; after: readonly string[] } | null {
  const before = dag.getNode(nodeId)?.consumes ?? []
  const after = sketchParamConsumes(before, sketch, (id) => dag.has(id))
  if (after === before || (after.length === before.length && after.every((id, i) => id === before[i]))) return null
  dag.setConsumes(nodeId, [...after])
  return { before, after }
}
