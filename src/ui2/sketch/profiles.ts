// WO-3299: the Browser's Profiles: every chain of curves the bake would follow (the same chaining,
// `chainComponents`), plus each standalone circle and ellipse, in document order. A
// profile is named, counted and selected as a whole; nothing here changes the sketch.
//
// Review A-11: the chains come from ONE pass over the sketch (it used to re-chain the whole sketch
// once per profile), and the list is kept per sketch revision, so the Browser, the sketch strip and
// the tool card share one result. A traced picture of ~1600 pieces took 85 s here; now well under 1 s.
import { chainComponents, type ChainComponent } from '../../lib/sketch/bake'
import { entityLabels } from '../../lib/sketch/browserModel'
import type { Sketch } from '../../lib/sketch/types'

export interface SketchProfile {
  /** The first entity's id: a stable key while the profile keeps its first piece. */
  readonly id: string
  readonly entityIds: readonly string[]
  readonly closed: boolean
  /** 'chain' of curves, or one 'circle' / 'ellipse'. */
  readonly shape: 'chain' | 'circle' | 'ellipse'
  /** A circle's or ellipse's own label ("Circle 1"); a chain is numbered by the caller. */
  readonly label: string | null
  /** Pieces in a chain, and whether every piece is a line. */
  readonly pieces: number
  readonly allLines: boolean
  /** A circle's diameter, mm. */
  readonly diameter: number | null
}

const CHAINED = new Set(['line', 'arc', 'spline', 'elliptical-arc'])

const byRevision = new WeakMap<Sketch, SketchProfile[]>()

export function sketchProfiles(sketch: Sketch): SketchProfile[] {
  const kept = byRevision.get(sketch)
  if (kept) return kept
  const out = computeProfiles(sketch)
  byRevision.set(sketch, out)
  return out
}

function computeProfiles(sketch: Sketch): SketchProfile[] {
  const componentOf = new Map<string, ChainComponent>()
  for (const component of chainComponents(sketch.entities, sketch.constraints)) {
    for (const step of component.steps) if (!componentOf.has(step.entity.id)) componentOf.set(step.entity.id, component)
  }
  const labels = entityLabels(sketch.entities)
  const seen = new Set<string>()
  const out: SketchProfile[] = []
  for (const e of sketch.entities) {
    if (e.construction || seen.has(e.id)) continue
    if (e.kind === 'circle' || e.kind === 'ellipse') {
      seen.add(e.id)
      out.push({
        id: e.id, entityIds: [e.id], closed: true, shape: e.kind, label: labels.get(e.id) ?? null,
        pieces: 1, allLines: false, diameter: e.kind === 'circle' ? e.radius * 2 : null,
      })
      continue
    }
    if (!CHAINED.has(e.kind)) continue
    const chain = componentOf.get(e.id)
    if (chain === undefined) continue
    const ids = chain.steps.map(s => s.entity.id)
    for (const id of ids) seen.add(id)
    out.push({
      id: e.id, entityIds: ids, closed: chain.closed, shape: 'chain', label: null,
      pieces: ids.length, allLines: chain.steps.every(s => s.entity.kind === 'line'), diameter: null,
    })
  }
  return out
}

/** Review A-23: nothing drawn yet, so the status reads Empty: no entity but construction or projected
 *  references. */
export function isEmptySketch(sketch: { entities: ReadonlyArray<{ construction: boolean; provenance?: string }> } | null): boolean {
  return sketch !== null && sketch.entities.every(e => e.construction || e.provenance === 'projected')
}
