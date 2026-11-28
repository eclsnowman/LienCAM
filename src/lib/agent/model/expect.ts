// SPDX-License-Identifier: MIT OR Apache-2.0
// WO-3349: an edit may say what it expects, and the reply says whether it got it
// (SolidCraft round-4 item 6, docs/research/solidcraft-recon/ROUND-4.md:180-196).
//
// Adapted from SolidCraft at pin 29acaf8642e987f02679ead4c3bde7f57e4cb514
// (MIT OR Apache-2.0), crates/mcp/src/tools.rs: the idea of an `expect
// {volume_mm3, tol, bodies, bbox}` riding on an edit, measured after the edit and
// reported back. The wording, the shapes and every measurement here are ours; no
// upstream text is copied.
//
// Why it exists: an agent's `ok: true` proves only that a command was recorded.
// The model can be recorded and still be the wrong part. So the caller states the
// number it planned, and the server measures the model it just built and says how
// far off it is -- the edit is KEPT either way (the agent decides what to do), and a
// miss comes back as a tool error with the miss stated first.
//
// Measurement is the Model page's own, read from where the page reads it:
//   - bodies and their ids: src/lib/agent/model/summary.ts (the Bodies census, which
//     is the scheduler's -- fresh the moment the rebuild returns);
//   - volume: the KERNEL's measure('volume') of each body's committed handle, the very
//     call that fills the Bodies list's volume column. It is read through the session's
//     live body source (ModelSession.liveBodySource(), the WO-3202 seam the page already
//     lends the session), never through the page's Bodies React state: that state is
//     refreshed from the change notice, i.e. AFTER this reply is built (modelSession.ts,
//     "the notice comes after the result is built"), so a volume read out of it here
//     would be the volume of the model as it stood BEFORE the edit -- an old number
//     reported as if it had been measured. The handle, by contrast, is the one the
//     rebuild this call just ran wrote (the replay finalizer publishes it before the
//     executor returns), so the kernel measures the edited model.
//   - bounding box: setBodyBounds() below, the body's box as the page's geometry row
//     holds it (the kernel has no box measure; nothing else can answer it).
// A fact nobody publishes is reported as not measured, never guessed -- and a number
// that cannot be shown to be the current model's is not published at all.

import type { ModelSession } from '../../../doc/modelSession'
import type { BodyHandle } from '../../../geom/geom-service'
import type { LiveBodySource } from '../../geometry/partFeatureBinding'
import type { JsonSchema } from '../schema'
import { firstSchemaProblem } from '../schema'
import { modelSummary } from './summary'

/** Relative tolerance on volume when the caller does not name one (ROUND-4:186). */
export const DEFAULT_TOLERANCE = 0.002

export interface ExpectVector {
  x: number
  y: number
  z: number
}

export interface ExpectBox {
  min: ExpectVector
  max: ExpectVector
}

/** What an edit promises, in the caller's words. */
export interface Expectation {
  /** Total material volume of the live bodies, in mm^3. */
  volume_mm3?: number
  /** Relative tolerance on volume (0 means exact). Default DEFAULT_TOLERANCE. */
  tol?: number
  /** How many live bodies the model should have. */
  bodies?: number
  /** The box the model should occupy. */
  bbox?: ExpectBox
}

/** What the model actually measured, as far as it could be measured. */
export interface MeasuredModel {
  volume_mm3: number | null
  bodies: number
  bbox: ExpectBox | null
}

export interface ExpectationReport {
  ok: boolean
  measured: MeasuredModel
  expected: { volume_mm3?: number; tol: number; bodies?: number; bbox?: ExpectBox }
  /** One plain sentence per miss, in the order volume, bodies, bbox. */
  mismatch: string[]
}

const VEC3: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['x', 'y', 'z'],
  properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
}

/** The `expect` argument, as the schema a caller reads and the validator that runs. */
export const EXPECT_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    volume_mm3: { type: 'number', minimum: 0 },
    tol: { type: 'number', minimum: 0, maximum: 1 },
    bodies: { type: 'integer', minimum: 0 },
    bbox: { type: 'object', additionalProperties: false, required: ['min', 'max'], properties: { min: VEC3, max: VEC3 } },
  },
}

// ---- what the page publishes about the bodies ---------------------------------
export type BodyBoundsProvider = () => Readonly<Record<string, ExpectBox>>

const bodyBoundsProviders = new WeakMap<ModelSession, BodyBoundsProvider>()

/** The Model page publishes each body's box (keyed by body id) so an `expect.bbox`
 *  can be checked. Pass null to withdraw it (the page's unmount). */
export function setBodyBounds(session: ModelSession, provider: BodyBoundsProvider | null): void {
  if (provider === null) bodyBoundsProviders.delete(session)
  else bodyBoundsProviders.set(session, provider)
}

function unionBox(boxes: readonly ExpectBox[]): ExpectBox | null {
  if (boxes.length === 0) return null
  const out: ExpectBox = {
    min: { x: Infinity, y: Infinity, z: Infinity },
    max: { x: -Infinity, y: -Infinity, z: -Infinity },
  }
  for (const box of boxes) {
    for (const axis of ['x', 'y', 'z'] as const) {
      out.min[axis] = Math.min(out.min[axis], box.min[axis])
      out.max[axis] = Math.max(out.max[axis], box.max[axis])
    }
  }
  return out
}

/** The model as it stands, measured the way the page shows it. */
export async function measureModel(session: ModelSession): Promise<MeasuredModel> {
  const summary = modelSummary(session)
  const { total } = await measureBodies(session)
  const bounds = bodyBoundsProviders.get(session)?.() ?? {}
  const boxes = summary.bodies.flatMap((body) => (bounds[body.id] === undefined ? [] : [bounds[body.id]]))
  return { volume_mm3: total, bodies: summary.bodies.length, bbox: unionBox(boxes) }
}

/** The kernel calls a volume needs: the geometry client the page lends the session. */
interface VolumeKernel {
  measure(handle: BodyHandle, kind: 'volume'): Promise<{ value: number }>
}

/** The session's live body source, with the kernel narrowed to what a volume needs.
 *  `ModelBodyKernel` (partFeatureBinding.ts) declares only the recognition calls, but
 *  the object the page lends is the geometry client, which also measures; an object
 *  without `measure` is simply not a volume source. */
function volumeSourceOf(session: ModelSession): { source: LiveBodySource; kernel: VolumeKernel } | null {
  const source = session.liveBodySource()
  if (source === null) return null
  const kernel = source.kernel() as unknown as Partial<VolumeKernel> | null
  if (kernel === null || typeof kernel !== 'object' || typeof kernel.measure !== 'function') return null
  return { source, kernel: kernel as VolumeKernel }
}

export interface BodyMeasurement {
  /** Each live body's volume, by body id. Null when one of them could not be measured. */
  volumes: Readonly<Record<string, number>> | null
  /** Their sum, or null when the model cannot say it. */
  total: number | null
}

/** Every live body's volume, measured by the kernel NOW, on the handles the model
 *  holds at this instant. Null (both fields) when the model cannot say it: no kernel
 *  lent to the session, a body with no committed handle, a kernel that refuses the
 *  body (an open shell has no volume), or a measurement that is not a number. Null is
 *  the honest answer there -- an older number is not. */
export async function measureBodies(session: ModelSession): Promise<BodyMeasurement> {
  const bodyIds = modelSummary(session).bodies.map((body) => body.id)
  // No live bodies is a measurement, not a gap: the model holds no material.
  if (bodyIds.length === 0) return { volumes: {}, total: 0 }
  const volumeSource = volumeSourceOf(session)
  if (volumeSource === null) return { volumes: null, total: null }
  const volumes: Record<string, number> = {}
  let total = 0
  for (const bodyId of bodyIds) {
    const handle = volumeSource.source.handleOf(bodyId)
    if (handle === undefined) return { volumes: null, total: null }
    try {
      const measured = await volumeSource.kernel.measure(handle, 'volume')
      if (!Number.isFinite(measured.value)) return { volumes: null, total: null }
      volumes[bodyId] = measured.value
      total += measured.value
    } catch {
      return { volumes: null, total: null }
    }
  }
  return { volumes, total }
}

// ---- reading and judging what the caller asked for ---------------------------

export type ExpectParse = { ok: true; expected: Expectation } | { ok: false; path: string; message: string }

function num(value: number): string {
  return Number(value.toFixed(4)).toString()
}

function vecText(vector: ExpectVector): string {
  return `(${num(vector.x)}, ${num(vector.y)}, ${num(vector.z)})`
}

function boxText(box: ExpectBox): string {
  return `min ${vecText(box.min)} max ${vecText(box.max)}`
}

/**
 * The `expect` argument, read. The structure and the types are already the schema's
 * job (the runner validates the whole argument object first, so a wrong type or an
 * unknown key is refused with its own path); this adds only what a schema cannot
 * say: an empty expect checks nothing, and a box whose min is above its max is not
 * a box.
 */
export function readExpect(value: unknown): ExpectParse {
  const expected = value as Expectation
  const named = (['volume_mm3', 'bodies', 'bbox'] as const).filter((key) => expected[key] !== undefined)
  if (named.length === 0) {
    return {
      ok: false,
      path: '$.expect',
      message: 'An expect that names nothing checks nothing. Give volume_mm3, bodies or bbox.',
    }
  }
  if (expected.bbox !== undefined) {
    for (const axis of ['x', 'y', 'z'] as const) {
      if (expected.bbox.min[axis] > expected.bbox.max[axis]) {
        return {
          ok: false,
          path: '$.expect.bbox',
          message: `Argument "expect.bbox" has min above max on ${axis}; send a box with min at or below max.`,
        }
      }
    }
  }
  return { ok: true, expected }
}

/** The report the reply carries: what was measured, what was expected, and every miss. */
export function evaluateExpectation(expected: Expectation, measured: MeasuredModel): ExpectationReport {
  const tol = expected.tol ?? DEFAULT_TOLERANCE
  const mismatch: string[] = []
  if (expected.volume_mm3 !== undefined) {
    if (measured.volume_mm3 === null) {
      mismatch.push(`volume: the model has no measured volume yet, expected ${num(expected.volume_mm3)} mm3`)
    } else {
      const allowed = Math.abs(expected.volume_mm3) * tol
      if (Math.abs(measured.volume_mm3 - expected.volume_mm3) > allowed) {
        // A zero expectation has no percentage to state: report the difference in mm3.
        const off = measured.volume_mm3 - expected.volume_mm3
        const swing = expected.volume_mm3 === 0
          ? `${num(off)} mm3`
          : `${off > 0 ? '+' : '-'}${num(Math.abs((off / expected.volume_mm3) * 100))} %`
        mismatch.push(
          `volume: measured ${num(measured.volume_mm3)} mm3, expected ${num(expected.volume_mm3)} mm3 (${swing}, tolerance ${num(tol * 100)} %)`,
        )
      }
    }
  }
  if (expected.bodies !== undefined && measured.bodies !== expected.bodies) {
    mismatch.push(`bodies: measured ${measured.bodies}, expected ${expected.bodies}`)
  }
  if (expected.bbox !== undefined) {
    if (measured.bbox === null) {
      mismatch.push(`bbox: the model has no body bounding box yet, expected ${boxText(expected.bbox)}`)
    } else if (JSON.stringify(measured.bbox) !== JSON.stringify(expected.bbox)) {
      mismatch.push(`bbox: measured ${boxText(measured.bbox)}, expected ${boxText(expected.bbox)}`)
    }
  }
  const expect: ExpectationReport['expected'] = { tol }
  if (expected.volume_mm3 !== undefined) expect.volume_mm3 = expected.volume_mm3
  if (expected.bodies !== undefined) expect.bodies = expected.bodies
  if (expected.bbox !== undefined) expect.bbox = expected.bbox
  return { ok: mismatch.length === 0, measured, expected: expect, mismatch }
}

/** The one sentence a miss reports first (the edit is kept; the agent decides). */
export function expectationMessage(commandId: string, report: ExpectationReport): string {
  return `Expectation not met: ${report.mismatch.join('; ')}. ${commandId} kept the edit; model.undo takes it back, or make another edit to correct it.`
}

/** The `expect` argument of a call, or undefined when it carried none. */
export function expectArgument(args: unknown): unknown {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return undefined
  return (args as Record<string, unknown>).expect
}

/** The arguments without their `expect`, so a command's own prepare/read sees exactly
 *  what it saw before WO-3349. */
export function withoutExpect(args: unknown): unknown {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return args
  const { expect: _ignored, ...rest } = args as Record<string, unknown>
  return rest
}

/** A structural problem in `expect`, in the validator's own words (path rooted at $.expect). */
export function expectSchemaProblem(value: unknown): { path: string; message: string } | undefined {
  return firstSchemaProblem(EXPECT_SCHEMA, value, '$.expect')
}
