// B-08 (workflow review rank 12): the line a Revolve turns about. Before this a revolve turned only
// about world Z or an axis datum, so a profile drawn on XY could not be revolved at all. Now it can
// also turn about world X or Y, or about a line drawn in its own sketch (a centreline). Every replay
// (the live part editor and the headless one CAM uses) reads the axis here, so they cannot differ.
//
// Payload: `axisRef` names a world axis or a sketch line; `axisDatumId` names an axis datum (WO-2222);
// neither means world Z through the origin, exactly as every revolve saved before this.
import type { FeatureDag } from '../doc'
import type { PlaneDef, ProfileRegion, Vec3 } from '../geom/geom-service'
import { axisLineOfNode } from './datumAxis'
import { localToWorld, vLength, vSub, vUnit } from './planeMath'

export type RevolveWorldAxis = 'x' | 'y' | 'z'

export type RevolveAxisRef =
  | { kind: 'world'; axis: 'x' | 'y' }
  | { kind: 'sketch-line'; sketchId: string; lineId: string }

/** The axis fields a revolve payload may carry. */
export interface RevolveAxisFields {
  axisDatumId?: string
  axisRef?: RevolveAxisRef
}

export interface RevolveAxisLine {
  origin: Vec3
  dir: Vec3
}

const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 }
const WORLD_DIR: Record<RevolveWorldAxis, Vec3> = {
  x: { x: 1, y: 0, z: 0 },
  y: { x: 0, y: 1, z: 0 },
  z: { x: 0, y: 0, z: 1 },
}

export function worldAxisLine(axis: RevolveWorldAxis): RevolveAxisLine {
  return { origin: ORIGIN, dir: WORLD_DIR[axis] }
}

function isWorldRef(ref: unknown): ref is { kind: 'world'; axis: 'x' | 'y' } {
  const r = ref as Record<string, unknown> | null
  return r !== null && typeof r === 'object' && r.kind === 'world' && (r.axis === 'x' || r.axis === 'y')
}

function isSketchLineRef(ref: unknown): ref is { kind: 'sketch-line'; sketchId: string; lineId: string } {
  const r = ref as Record<string, unknown> | null
  return r !== null && typeof r === 'object' && r.kind === 'sketch-line' && typeof r.sketchId === 'string' && typeof r.lineId === 'string'
}

/** The plane a sketch node's profiles lie on (its first region's), or undefined. */
export function sketchPlaneOf(dag: FeatureDag, sketchId: string): PlaneDef | undefined {
  const regions = dag.getNode(sketchId)?.payload.regions
  if (!Array.isArray(regions)) return undefined
  return (regions as ProfileRegion[]).find((r) => r?.plane !== undefined)?.plane
}

/** The straight lines of a sketch node (construction lines included), by entity id. */
export function sketchLinesOf(dag: FeatureDag, sketchId: string): Array<{ id: string; start: { x: number; y: number }; end: { x: number; y: number }; construction: boolean }> {
  const sketch = dag.getNode(sketchId)?.payload.sketch as { entities?: unknown } | undefined
  if (sketch === undefined || !Array.isArray(sketch.entities)) return []
  const out: Array<{ id: string; start: { x: number; y: number }; end: { x: number; y: number }; construction: boolean }> = []
  for (const e of sketch.entities as Array<Record<string, unknown>>) {
    if (e?.kind !== 'line' || typeof e.id !== 'string') continue
    const s = e.start as { x?: unknown; y?: unknown } | undefined
    const t = e.end as { x?: unknown; y?: unknown } | undefined
    if (![s?.x, s?.y, t?.x, t?.y].every((v) => typeof v === 'number' && Number.isFinite(v))) continue
    out.push({ id: e.id, start: { x: s!.x as number, y: s!.y as number }, end: { x: t!.x as number, y: t!.y as number }, construction: e.construction === true })
  }
  return out
}

/** A sketch line as a world line, first point to second. */
export function sketchLineAxis(dag: FeatureDag, sketchId: string, lineId: string): RevolveAxisLine | undefined {
  const plane = sketchPlaneOf(dag, sketchId)
  const line = sketchLinesOf(dag, sketchId).find((l) => l.id === lineId)
  if (plane === undefined || line === undefined) return undefined
  const a = localToWorld(plane, line.start)
  const b = localToWorld(plane, line.end)
  const d = vSub(b, a)
  if (!(vLength(d) > 1e-9)) return undefined
  return { origin: a, dir: vUnit(d) }
}

export type RevolveAxisResult = { ok: true; axis: RevolveAxisLine } | { ok: false; reason: string }

/** The line a revolve payload turns about: its axisRef, else its axis datum, else world Z. */
export function revolveAxisLine(dag: FeatureDag, payload: RevolveAxisFields): RevolveAxisResult {
  const ref = payload.axisRef
  if (ref !== undefined) {
    if (isWorldRef(ref)) return { ok: true, axis: worldAxisLine(ref.axis) }
    if (isSketchLineRef(ref)) {
      const line = sketchLineAxis(dag, ref.sketchId, ref.lineId)
      return line === undefined
        ? { ok: false, reason: `revolve axis line '${ref.lineId}' is not a line of sketch '${ref.sketchId}'` }
        : { ok: true, axis: line }
    }
    return { ok: false, reason: 'revolve axis reference is not readable' }
  }
  if (payload.axisDatumId !== undefined) {
    const line = axisLineOfNode(dag, payload.axisDatumId)
    if (line === undefined) return { ok: false, reason: `revolve axis '${payload.axisDatumId}' has no resolved line` }
    return { ok: true, axis: { origin: line.origin, dir: line.dir } }
  }
  return { ok: true, axis: worldAxisLine('z') }
}

/** The node ids a revolve with these axis fields consumes for its axis (the datum, if any; a
 *  sketch line's sketch is the profile's sketch or is consumed too). */
export function revolveAxisConsumes(fields: RevolveAxisFields): string[] {
  if (fields.axisRef !== undefined && isSketchLineRef(fields.axisRef)) return [fields.axisRef.sketchId]
  if (fields.axisRef === undefined && fields.axisDatumId !== undefined) return [fields.axisDatumId]
  return []
}
