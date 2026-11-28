// SPDX-License-Identifier: MIT OR Apache-2.0
// WO-3349: `model.check_parameters` -- try a set of parameter values, say what the
// model looked like while it held them, and put the model back
// (SolidCraft round-4 item 6, docs/research/solidcraft-recon/ROUND-4.md:185-188).
//
// Adapted from SolidCraft at pin 29acaf8642e987f02679ead4c3bde7f57e4cb514
// (MIT OR Apache-2.0), crates/mcp/src/tools.rs `check_parameters`: checkpoint, apply
// the values, measure and report, restore, say `restored`. The wording and every
// mechanism here are ours.
//
// Why it exists: an agent that is not sure a value is right should be able to look
// without editing the part. This is a probe, not an edit: it applies the values as ONE
// history step (one rebuild, the parent of every "one call, one step" rule here), reads
// the model, then takes that step back.
//
// The checkpoint is the one Undo step, and one step is all it takes:
//   1. session.history.checkpoint() plus the touched-id stacks, copied;
//   2. every expression checked by session.params.prepareExpression() BEFORE anything
//      runs -- a value the Parameters table would refuse is refused here, with the
//      table's own words, and nothing changes;
//   3. one session.execute() of one composite command;
//   4. the measurement, while the model still holds the tried values (the kernel's own
//      measure('volume') of the handles that rebuild just wrote, so it is the TRIAL's
//      volume and not the page's Bodies state, which is refreshed only after the notice
//      below -- after the trial is gone);
//   5. session.undo() -- the Undo the screen's button would do -- then the stacks put
//      back from the checkpoint. The last part matters: an Undo alone leaves the trial
//      on the REDO side, and the next Redo would silently re-apply it.
// If step 5 cannot restore the model, the reply says so loudly and names the values the
// model still holds (`restored: false`); nothing is hidden.

import { CompositeCommand } from '../../../doc/commands'
import { formatParamDiag } from '../../../doc/params/format'
import { paramNameFromNodeId } from '../../../doc/params/node-id'
import type { ModelSession } from '../../../doc/modelSession'
import { refuse, type ModelDiagnostic, type ModelProbeSpec } from '../registry'
import type { JsonSchema } from '../schema'
import { measureBodies } from './expect'
import { modelSummary } from './summary'

export type CheckReportSection = 'measure' | 'errors' | 'cylinders'

export interface CheckParameterTrial {
  name: string
  expression: string
}

export interface CheckParametersInput {
  set: CheckParameterTrial[]
  report?: CheckReportSection[]
}

export interface CheckedParameter {
  name: string
  expression: string
  value: number
  status: string
}

export interface CheckedBody {
  id: string
  name: string
  volume?: number
}

export interface CheckParametersReport {
  /** The values that were tried, name trimmed, exactly as the Parameters table would take them. */
  set: CheckParameterTrial[]
  /** The sections asked for, in the order they were asked for. */
  report: CheckReportSection[]
  /** The model while it held the tried values, when `measure` was asked for. */
  measured: { volume_mm3: number | null; parameters: CheckedParameter[]; bodies: CheckedBody[] } | null
  /** Every node that would not build while the trial stood, when `errors` was asked for. */
  errors: { failed: string[]; diagnostics: ModelDiagnostic[] } | null
  /** Cylinders, when asked for. The ModelSession publishes no cylinder census (only
   *  volumes, boxes and planar faces), so this says so instead of guessing. */
  cylinders: { available: false; reason: string } | null
  /** True when the model is exactly as it was: same document, same parameter values,
   *  and the Undo / Redo stacks where they started. */
  restored: boolean
  /** Empty when restored. Otherwise the values the model STILL holds. */
  held: CheckedParameter[]
}

const TRIAL: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'expression'],
  properties: { name: { type: 'string' }, expression: { type: 'string' } },
}

const ROW: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'expression', 'value', 'status'],
  properties: {
    name: { type: 'string' },
    expression: { type: 'string' },
    value: { type: 'number' },
    status: { type: 'string', enum: ['ok', 'dirty', 'running', 'failed', 'degraded', 'suppressed', 'rolledBack'] },
  },
}

const BODY_ROW: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name'],
  properties: { id: { type: 'string' }, name: { type: 'string' }, volume: { type: 'number' } },
}

const DIAGNOSTIC: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['nodeId', 'code', 'message'],
  properties: { nodeId: { type: 'string' }, code: { type: 'string' }, message: { type: 'string' } },
}

const MEASURED: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['volume_mm3', 'parameters', 'bodies'],
  properties: {
    volume_mm3: { type: ['number', 'null'] },
    parameters: { type: 'array', items: ROW },
    bodies: { type: 'array', items: BODY_ROW },
  },
}

const ERRORS: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['failed', 'diagnostics'],
  properties: {
    failed: { type: 'array', items: { type: 'string' } },
    diagnostics: { type: 'array', items: DIAGNOSTIC },
  },
}

const CYLINDERS: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['available', 'reason'],
  properties: { available: { type: 'boolean' }, reason: { type: 'string' } },
}

/** One plain string for everything the model holds: the document and the Parameters
 *  table. Two equal strings mean the trial left no trace. */
export function modelSnapshot(session: ModelSession): string {
  return [
    session.dag.serialize(),
    session.params.names().map((name) => `${name}=${session.params.expressionOf(name) ?? ''}`).join('\n'),
  ].join('\n--params--\n')
}

function rowsOf(session: ModelSession, names: readonly string[]): CheckedParameter[] {
  return names.map((name) => ({
    name,
    expression: session.params.expressionOf(name) ?? '',
    value: session.params.valueOf(name) ?? 0,
    status: session.params.statusOf(name),
  }))
}

/** What the model looked like while it held the tried values. The volume, per body and
 *  in total, is the kernel's measurement taken at this instant -- the trial's own
 *  geometry, on the handles the trial's rebuild wrote -- not the page's Bodies state,
 *  which is only refreshed after the probe's notice (i.e. after the trial is gone). */
async function measuredSection(session: ModelSession, names: readonly string[]): Promise<CheckParametersReport['measured']> {
  const summary = modelSummary(session)
  const measured = await measureBodies(session)
  const bodies: CheckedBody[] = summary.bodies.map((body) => {
    const volume = measured.volumes?.[body.id]
    return { id: body.id, name: body.name, ...(volume === undefined ? {} : { volume }) }
  })
  return { volume_mm3: measured.total, parameters: rowsOf(session, names), bodies }
}

function errorsSection(session: ModelSession): CheckParametersReport['errors'] {
  const failed: string[] = []
  const diagnostics: ModelDiagnostic[] = []
  for (const id of [...session.dag.nodeIds()].sort()) {
    const status = session.scheduler.statusOf(id)
    if (status !== 'failed' && status !== 'degraded') continue
    failed.push(id)
    // A parameter's own failure is a typed PARAM_* diagnostic through the table (the
    // words the Parameters table shows); every other node reports the scheduler's.
    const paramName = paramNameFromNodeId(id)
    const found = paramName === undefined ? session.scheduler.diagnosticsOf(id) : session.params.diagnosticsOf(paramName)
    for (const diagnostic of found) {
      const detail = Object.entries(diagnostic.params ?? {}).map(([key, value]) => `${key}=${value}`).join(', ')
      diagnostics.push({ nodeId: id, code: diagnostic.code, message: detail === '' ? diagnostic.code : `${diagnostic.code}: ${detail}` })
    }
  }
  return { failed, diagnostics }
}

const CYLINDERS_UNAVAILABLE: CheckParametersReport['cylinders'] = {
  available: false,
  reason: 'The model does not publish a cylinder census: its summary carries bodies, volumes, boxes and planar faces. Ask model.summary for the faces, or measure the body in the app.',
}

export const checkParametersSpec: ModelProbeSpec<CheckParametersInput, CheckParametersReport> = {
  id: 'model.check_parameters',
  kind: 'probe',
  effect: 'edit',
  input: {
    type: 'object',
    additionalProperties: false,
    required: ['set'],
    properties: {
      set: { type: 'array', items: TRIAL },
      report: { type: 'array', items: { type: 'string', enum: ['measure', 'errors', 'cylinders'] } },
    },
  },
  output: {
    type: 'object',
    additionalProperties: false,
    required: ['set', 'report', 'measured', 'errors', 'cylinders', 'restored', 'held'],
    properties: {
      set: { type: 'array', items: TRIAL },
      report: { type: 'array', items: { type: 'string', enum: ['measure', 'errors', 'cylinders'] } },
      measured: { ...MEASURED, type: ['object', 'null'] },
      errors: { ...ERRORS, type: ['object', 'null'] },
      cylinders: { ...CYLINDERS, type: ['object', 'null'] },
      restored: { type: 'boolean' },
      held: { type: 'array', items: ROW },
    },
  },
  async run(session, input) {
    const wanted = (input.report ?? ['measure']).filter((section, index, all) => all.indexOf(section) === index)
    const set = input.set.map((entry) => ({ name: entry.name.trim(), expression: entry.expression }))
    if (set.length === 0) {
      return refuse('invalid-arguments', 'check_parameters needs at least one name and expression in set.', '$.set')
    }

    // 1. Every value must be one the Parameters table would take, checked before
    //    anything changes: a refused expression means no trial at all.
    const commands = []
    const touched: string[] = []
    for (const [index, entry] of set.entries()) {
      const prepared = session.params.prepareExpression(entry.name, entry.expression)
      if (!prepared.ok) {
        return refuse('refused', formatParamDiag(prepared.diag) as string, `$.set[${index}]`)
      }
      commands.push(prepared.command)
      for (const id of prepared.touched) if (!touched.includes(id)) touched.push(id)
    }

    const label = `Agent: check ${set.map((entry) => `${entry.name} = ${entry.expression}`).join(', ')}`
    const before = modelSnapshot(session)
    const checkpoint = session.history.checkpoint()
    const pastTouched = [...session.touchedPast.current]
    const futureTouched = [...session.touchedFuture.current]

    // 2. One step, one rebuild: the trial stands exactly as one Undo step would.
    await session.execute({ label, commands: [new CompositeCommand(commands, label)], touched })

    // 3. What the model looks like while it holds the tried values.
    const report: CheckParametersReport = {
      set,
      report: wanted,
      measured: wanted.includes('measure') ? await measuredSection(session, set.map((entry) => entry.name)) : null,
      errors: wanted.includes('errors') ? errorsSection(session) : null,
      cylinders: wanted.includes('cylinders') ? CYLINDERS_UNAVAILABLE : null,
      restored: false,
      held: [],
    }

    // 4. The Undo the screen's button would do, then the stacks back where they were.
    let undone = false
    try {
      undone = (await session.undo()) !== undefined
    } catch {
      undone = false
    }
    session.history.restoreCheckpoint(checkpoint)
    session.touchedPast.current.splice(0, session.touchedPast.current.length, ...pastTouched)
    session.touchedFuture.current.splice(0, session.touchedFuture.current.length, ...futureTouched)

    report.restored = undone && modelSnapshot(session) === before
    if (!report.restored) {
      report.held = rowsOf(session, set.map((entry) => entry.name))
      return {
        value: report,
        touched,
        problem: {
          code: 'restore-failed',
          message: `The trial could not be taken back; the model still holds ${report.held.map((row) => `${row.name} = ${row.expression}`).join(', ')}. Press Undo, or set those values back, before you rely on the model.`,
        },
      }
    }
    return { value: report, touched }
  },
}
