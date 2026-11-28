// B-05 slice 1: replay a part in one of its configurations.
//
// Design (.planning/B05-CONFIGURATIONS-DESIGN-2026-11-04.md, Architect YES 11-04): a configuration
// is a VIEW of the part's one history -- the parameter formulas it overrides and the steps it switches
// off. It never edits the history. A replay of a configuration runs on a working copy of the
// document (the headless replay already loads one from the archive): this function puts the
// configuration's formulas into the parameter nodes and switches its steps off there, and the
// ordinary regeneration does the rest (parameter evaluation, the driven-size resolver, sketch
// re-solves, suppression cascade). No second engine, no kernel change.
//
// A configuration that changes nothing (the default: every formula as in the history, nothing
// switched off) leaves the copy byte-identical.
import type { FeatureDag } from './dag'
import { isGenesisNodeId } from './genesis'
import { EDGE_JOIN } from './stable-id'
import { paramNodeId } from './params/node-id'
import { parseExpression } from './params/parser'
import { ParamParseError } from './params/types'

/** What one configuration puts into effect (from lib/project/partConfigurations resolveConfiguration). */
export interface DocumentConfiguration {
  /** Shown in refusals ("Short"). */
  name: string
  /** Parameter name -> formula in effect (the base formula, or this configuration's override). */
  expressions: Readonly<Record<string, string>>
  /** Steps this configuration switches off. Steps that use one go off with it (the dag cascades). */
  suppressedStepIds: readonly string[]
}

export type ConfigurationApplied = { ok: true; changed: string[] } | { ok: false; text: string }

/**
 * Put `configuration` into `dag` (a working copy, never the open document). Every check runs before
 * anything is written, so a refusal leaves the copy as it was. Returns the node ids it changed.
 */
export function applyConfiguration(dag: FeatureDag, configuration: DocumentConfiguration): ConfigurationApplied {
  const refuse = (text: string): ConfigurationApplied => ({ ok: false, text })
  const edits: Array<{ id: string; payload: Record<string, unknown>; consumes: string[] }> = []
  for (const name of Object.keys(configuration.expressions).sort()) {
    const source = configuration.expressions[name]
    const id = paramNodeId(name)
    const node = dag.getNode(id)
    if (node === undefined || node.kind !== 'parameter') {
      return refuse(`Configuration ${configuration.name} sets ${name}, which is not a parameter of this part.`)
    }
    if (node.payload.expression === source) continue
    let parsed
    try {
      parsed = parseExpression(source)
    } catch (err) {
      if (!(err instanceof ParamParseError)) throw err
      return refuse(`Configuration ${configuration.name} sets ${name} = ${source}, which cannot be read.`)
    }
    if (parsed.refs.includes(name)) {
      return refuse(`Configuration ${configuration.name} sets ${name} = ${source}, which uses ${name} itself.`)
    }
    edits.push({ id, payload: { ...node.payload, expression: source, ast: parsed.ast }, consumes: parsed.refs.map(paramNodeId) })
  }
  // A formula may use another parameter; the configuration's formulas together must not loop.
  const refsOf = new Map<string, readonly string[]>()
  for (const id of dag.nodeIds()) {
    const node = dag.getNode(id)
    if (node?.kind === 'parameter') refsOf.set(id, node.consumes.filter((c) => c.startsWith('param:')))
  }
  for (const edit of edits) refsOf.set(edit.id, edit.consumes)
  const state = new Map<string, 'open' | 'done'>()
  const loops = (id: string): boolean => {
    if (state.get(id) === 'done') return false
    if (state.get(id) === 'open') return true
    state.set(id, 'open')
    for (const ref of refsOf.get(id) ?? []) if (loops(ref)) return true
    state.set(id, 'done')
    return false
  }
  for (const edit of edits) {
    if (loops(edit.id)) {
      return refuse(`Configuration ${configuration.name} makes ${edit.id.slice('param:'.length)} depend on itself through other parameters.`)
    }
  }

  const off: string[] = []
  for (const id of configuration.suppressedStepIds) {
    if (!dag.has(id)) return refuse(`Configuration ${configuration.name} switches off ${id}, which is not a step of this part.`)
    if (isGenesisNodeId(id)) return refuse(`Configuration ${configuration.name} cannot switch off ${id}: every part needs it.`)
    if (!dag.isSuppressed(id)) off.push(id)
  }

  const changed: string[] = []
  for (const edit of edits) {
    dag.setConsumes(edit.id, edit.consumes)
    dag.setPayload(edit.id, edit.payload)
    changed.push(edit.id)
  }
  for (const id of off) {
    dag.setSuppressed(id, true)
    changed.push(id)
  }
  return { ok: true, changed }
}

/** A picked face or edge whose making step a configuration switches off (B-05 slice 3). */
export interface SwitchedOffPick {
  stableId: string
  kind: 'face' | 'edge'
  /** The switched-off step that made the face (or one of the edge's two faces). */
  stepId: string
}

/** The step that made a face: a face id starts with it (docs/stable-id-spec.md, "F12:XTR:cap1"). */
export function stepOfFaceId(faceId: string): string {
  const colon = faceId.indexOf(':')
  return colon < 0 ? faceId : faceId.slice(0, colon)
}

/**
 * The first of `stableIds` that `dag` (a working copy with a configuration applied) no longer makes:
 * a face whose step is off, or an edge with a face whose step is off. An edge id is "(A<AND>B)",
 * optionally followed by "@token". Ids of steps the dag does not hold are left alone (another
 * check reports those).
 */
export function switchedOffPick(dag: FeatureDag, stableIds: readonly string[]): SwitchedOffPick | undefined {
  for (const stableId of stableIds) {
    const edge = stableId.startsWith('(')
    const faces = edge ? stableId.slice(1, stableId.lastIndexOf(')')).split(EDGE_JOIN) : [stableId]
    for (const face of faces) {
      const stepId = stepOfFaceId(face)
      if (dag.has(stepId) && dag.isEffectivelySuppressed(stepId)) return { stableId, kind: edge ? 'edge' : 'face', stepId }
    }
  }
  return undefined
}
