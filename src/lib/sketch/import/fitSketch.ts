// WO-3309: Fit arcs on the open sketch. Imported or drawn polylines are plain line and arc
// entities; this bakes just those (with the coincident joints between them), fits arcs and merges
// lines with the same fit the layer optimiser uses, and gives the document change that swaps them
// for the fitted entities. Circles, splines, ellipses, text, blocks, construction, projected and
// offset-linked geometry are left exactly as they are. A chain of lines and arcs that carries any
// design intent (anything else in the sketch that refers to one of its entities, of any kind, or to
// one of its joints) is left as drawn too, so Apply never drops a constraint or dimension or strands
// a pattern, offset or text on a path; only the joints of the chains it refits go with them
// (the fitted geometry is a fresh lift, joined by its own coincident constraints, as an import is).
import type { Loop2D } from '../../../types'
import { bakeSketch } from '../bake'
import { liftLoops } from '../lift'
import type { Sketch, SketchConstraint, SketchDimension, SketchEntity } from '../types'
import { closeFittedLoops, fitArcsProposal, layerOf, loopPieceCounts, onLayer, type FitArcsProposal } from './index'

export interface SketchFitArcs {
  readonly fit: FitArcsProposal
  /** The baked loops of the entities that would be refitted. */
  readonly before: Loop2D[]
  /** The entity ids that would be replaced. */
  readonly replaced: readonly string[]
  /** The document after the fit, for the document port's replace(). */
  apply(newId?: () => string): { entities: SketchEntity[]; constraints: SketchConstraint[]; dimensions: SketchDimension[] }
}

function refittable(e: SketchEntity): boolean {
  return (e.kind === 'line' || e.kind === 'arc') && !e.construction && !e.provenance && !e.offsetLink && !e.projectionLink
}

/** Every string anywhere inside a value. */
function strings(value: unknown, out: Set<string>): Set<string> {
  if (typeof value === 'string') out.add(value)
  else if (Array.isArray(value)) for (const v of value) strings(v, out)
  else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, out)
  return out
}

const namesAny = (item: unknown, ids: ReadonlySet<string>) => [...strings(item, new Set())].some(s => ids.has(s))

/** A value's strings without its own `id`. */
const stringsBesidesId = (item: object, out: Set<string>) => strings(Object.entries(item).filter(([k]) => k !== 'id').map(([, v]) => v), out)

/**
 * The plain line and arc chains nothing else relies on: their entity ids. One general scan: a
 * candidate is left out of the refit whenever its id appears as a string anywhere in the sketch
 * outside its own `id` (another entity such as text on a path, a dimension, a pattern, a block, a
 * field this code has never heard of), and so is every chain with a joint that is referred to.
 * Only coincident joints between candidates are free to go with their chain.
 */
function freeChains(sketch: Sketch): Set<string> {
  const all = new Set(sketch.entities.map(e => e.id))
  const candidates = new Set(sketch.entities.filter(refittable).map(e => e.id))
  const named = (item: unknown) => [...strings(item, new Set())].filter(s => all.has(s))
  const parent = new Map([...candidates].map(id => [id, id]))
  const root = (id: string): string => { let r = id; while (parent.get(r) !== r) r = parent.get(r)!; return r }
  const refs = new Set<string>()
  for (const e of sketch.entities) stringsBesidesId(e, refs)
  // every other top-level field, except the sketch's own id and the cached last solve (which lists
  // entity ids but depends on none of them: it is recomputed on open)
  for (const [key, value] of Object.entries(sketch)) {
    if (key !== 'id' && key !== 'entities' && key !== 'constraints' && key !== 'solveStatus') strings(value, refs)
  }
  const joints: SketchConstraint[] = []
  for (const c of sketch.constraints) {
    const ids = named(c)
    if (c.kind === 'coincident' && ids.every(id => candidates.has(id))) {
      joints.push(c)
      for (const id of ids.slice(1)) parent.set(root(id), root(ids[0]))
    } else {
      stringsBesidesId(c, refs)
    }
  }
  const pinned = new Set([...candidates].filter(id => refs.has(id)))
  for (const j of joints) if (refs.has(j.id)) for (const id of named(j)) pinned.add(id)
  const pinnedRoots = new Set([...pinned].map(root))
  // a chain joined across two drawing layers stays as drawn too (its joint would be lost)
  const layerAt = new Map<string, string | undefined>()
  for (const e of sketch.entities) {
    if (!candidates.has(e.id)) continue
    const r = root(e.id)
    if (layerAt.has(r) && layerAt.get(r) !== layerOf(e)) pinnedRoots.add(r)
    else layerAt.set(r, layerOf(e))
  }
  return new Set([...candidates].filter(id => !pinnedRoots.has(root(id))))
}

/** The fit for a sketch's free plain lines and arcs, or null when it has none. */
export function fitSketchLinesAndArcs(sketch: Sketch, toleranceMm: number): SketchFitArcs | null {
  const ids = freeChains(sketch)
  if (ids.size === 0) return null
  // Fit drawing layer by drawing layer, so each fitted piece stays on the layer it came from.
  const groups = new Map<string | undefined, SketchEntity[]>()
  for (const e of sketch.entities) {
    if (!ids.has(e.id)) continue
    const g = groups.get(layerOf(e)) ?? []
    g.push(e)
    groups.set(layerOf(e), g)
  }
  const fitted: { layer: string | undefined; before: Loop2D[]; proposed: Loop2D[] }[] = []
  for (const [layer, pieces] of groups) {
    const own = new Set(pieces.map(e => e.id))
    const joints = sketch.constraints.filter(c => c.kind === 'coincident' && namesAny(c, own))
    const before = bakeSketch({ ...sketch, entities: pieces, constraints: joints, dimensions: [], blockDefs: undefined }).loops
    // The optimiser works on points: hand it the baked points (arcs sampled), and count the
    // pieces before from the baked segments (one per line or arc entity).
    const proposed = closeFittedLoops(fitArcsProposal(before.map(l => ({ ...l, segments: undefined })), toleranceMm).proposed, { rawSamples: false })
    fitted.push({ layer, before, proposed })
  }
  const before = fitted.flatMap(f => f.before)
  if (before.length === 0) return null
  const proposed = fitted.flatMap(f => f.proposed)
  return {
    fit: { proposed, before: loopPieceCounts(before), after: loopPieceCounts(proposed) },
    before,
    replaced: [...ids],
    apply: (newId) => {
      const lifted = fitted.map(f => {
        const l = liftLoops(f.proposed, newId ? { newId } : {})
        return { entities: f.layer === undefined ? l.entities : l.entities.map(e => onLayer(e, f.layer!)), constraints: l.constraints }
      })
      return {
        entities: [...sketch.entities.filter(e => !ids.has(e.id)), ...lifted.flatMap(l => l.entities)],
        constraints: [...sketch.constraints.filter(c => !namesAny(c, ids)), ...lifted.flatMap(l => l.constraints)],
        dimensions: sketch.dimensions.filter(d => !namesAny(d, ids)),
      }
    },
  }
}
