// WO-3357 (Design redo lane A): one sketch holds many layers.
//
// A Sketch carries `layers` (id, name, colour, line look, visible, locked), a
// `currentLayerId` and optional `groups`; every entity carries the `layerId` of
// the layer it is on. Layer ids are minted ONCE and never change - Finish writes
// a normal 2D layer with the SAME id for every visible sketch layer, so the loop
// ids an operation picked stay stable across Finish -> reopen -> Finish.
//
// Pure helpers over plain data: no store, no React. Every edit helper returns
// `{ ok: true, sketch }` or `{ ok: false, message }` - a refusal says why
// (rule 11: the only refusals are things the sketch cannot do).

import type { Layer2D, Loop2D } from '../../types'
import { bakeSketch, type BakeOptions, type BakeResult } from './bake'
import { patternGoverningIds } from './patterns'
import { constraintRefIds, dimensionRefIds, offsetSourceRefIds } from './refIds'
import type { Sketch, SketchEntity, SketchGroup, SketchLayer, SketchLineLook } from './types'

export type SketchLayerEdit = { ok: true; sketch: Sketch } | { ok: false; message: string }

const DEFAULT_LAYER_COLOR = '#4fc3f7'

/** A fresh layer record. `id` is minted by the caller (once, never renamed). */
export function makeSketchLayer(
  id: string,
  name: string,
  opts: { color?: string; lineLook?: SketchLineLook; visible?: boolean; locked?: boolean } = {},
): SketchLayer {
  return {
    id,
    name,
    color: opts.color ?? DEFAULT_LAYER_COLOR,
    lineLook: opts.lineLook ?? 'solid',
    visible: opts.visible ?? true,
    locked: opts.locked ?? false,
  }
}

/** The layer an entity is on. Every entity of a stored document carries its
 *  `layerId` (stampEntityLayers); an entity a tool just built and nothing has
 *  placed yet is on the current layer, which is where it is about to land. */
export function entityLayerId(sketch: Pick<Sketch, 'currentLayerId'>, entity: SketchEntity): string {
  return entity.layerId ?? sketch.currentLayerId
}

export function findSketchLayer(sketch: Pick<Sketch, 'layers'>, layerId: string): SketchLayer | undefined {
  return sketch.layers.find((l) => l.id === layerId)
}

/** True when the sketch holds a layer with this id. */
export function sketchHasLayer(sketch: Pick<Sketch, 'layers'>, layerId: string): boolean {
  return sketch.layers.some((l) => l.id === layerId)
}

/** Top-level entities on one layer (block instances count once, as themselves:
 *  their members take the instance's layer - owner ruling 1). */
export function entitiesOnLayer(sketch: Sketch, layerId: string): SketchEntity[] {
  return sketch.entities.filter((e) => entityLayerId(sketch, e) === layerId)
}

/** Give every entity without a layer the current layer. Returns the SAME
 *  object when nothing needed stamping (cheap to call on every write). */
export function stampEntityLayers(sketch: Sketch): Sketch {
  if (sketch.entities.every((e) => e.layerId !== undefined)) return sketch
  return {
    ...sketch,
    entities: sketch.entities.map((e) => (e.layerId === undefined ? { ...e, layerId: sketch.currentLayerId } : e)),
  }
}

/** A deferred write (a solver result) may carry entities copied before the
 *  store stamped them. Each entity keeps the layer the live sketch holds it on
 *  (by id); only a still-unplaced one takes the current layer. Never moves an
 *  entity between layers. */
export function carryEntityLayers(live: Sketch, next: Sketch): Sketch {
  if (next.entities.every((e) => e.layerId !== undefined)) return next
  const held = new Map(live.entities.map((e) => [e.id, e.layerId]))
  return stampEntityLayers({
    ...next,
    entities: next.entities.map((e) => {
      const layerId = e.layerId ?? held.get(e.id)
      return layerId === e.layerId ? e : { ...e, layerId }
    }),
  })
}

// ---- layer edits -------------------------------------------------------------------------------

export function addSketchLayer(sketch: Sketch, layer: SketchLayer, opts: { makeCurrent?: boolean } = {}): SketchLayerEdit {
  if (sketchHasLayer(sketch, layer.id)) {
    return { ok: false, message: `This sketch already has a layer with id "${layer.id}".` }
  }
  return {
    ok: true,
    sketch: {
      ...sketch,
      layers: [...sketch.layers, layer],
      currentLayerId: opts.makeCurrent ? layer.id : sketch.currentLayerId,
    },
  }
}

/** Rename a layer. The id never changes, so loop ids and operation picks hold. */
export function renameSketchLayer(sketch: Sketch, layerId: string, name: string): SketchLayerEdit {
  const trimmed = name.trim()
  if (trimmed.length === 0) return { ok: false, message: 'A layer needs a name.' }
  if (!sketchHasLayer(sketch, layerId)) return { ok: false, message: `No layer "${layerId}" in this sketch.` }
  return {
    ok: true,
    sketch: { ...sketch, layers: sketch.layers.map((l) => (l.id === layerId ? { ...l, name: trimmed } : l)) },
  }
}

/** Change a layer's display or edit properties (colour, line look, visible, locked, reference). */
export function setSketchLayerProps(
  sketch: Sketch,
  layerId: string,
  props: Partial<Pick<SketchLayer, 'color' | 'lineLook' | 'visible' | 'locked' | 'reference' | 'lineWeight'>>,
): SketchLayerEdit {
  if (!sketchHasLayer(sketch, layerId)) return { ok: false, message: `No layer "${layerId}" in this sketch.` }
  return {
    ok: true,
    sketch: { ...sketch, layers: sketch.layers.map((l) => (l.id === layerId ? { ...l, ...props } : l)) },
  }
}

/** Delete a layer. Its entities move to `moveTo` when given; otherwise a layer
 *  that still holds entities is refused (deleting drawn geometry is the
 *  operator's explicit choice, never a side effect of removing a layer). The
 *  last layer cannot be deleted - a sketch always has one. */
export function deleteSketchLayer(sketch: Sketch, layerId: string, opts: { moveTo?: string } = {}): SketchLayerEdit {
  const layer = findSketchLayer(sketch, layerId)
  if (!layer) return { ok: false, message: `No layer "${layerId}" in this sketch.` }
  if (sketch.layers.length === 1) return { ok: false, message: `"${layer.name}" is the sketch's only layer.` }
  const holders = entitiesOnLayer(sketch, layerId)
  if (opts.moveTo !== undefined) {
    if (opts.moveTo === layerId || !sketchHasLayer(sketch, opts.moveTo)) {
      return { ok: false, message: `Cannot move "${layer.name}"'s entities to layer "${opts.moveTo}".` }
    }
  } else if (holders.length > 0) {
    return {
      ok: false,
      message: `"${layer.name}" still holds ${holders.length} item${holders.length === 1 ? '' : 's'}; move or delete them first.`,
    }
  }
  const layers = sketch.layers.filter((l) => l.id !== layerId)
  const entities = opts.moveTo === undefined
    ? sketch.entities
    : sketch.entities.map((e) => (entityLayerId(sketch, e) === layerId ? { ...e, layerId: opts.moveTo } : e))
  const currentLayerId = sketch.currentLayerId === layerId
    ? (opts.moveTo ?? layers[0].id)
    : sketch.currentLayerId
  return { ok: true, sketch: { ...sketch, layers, entities, currentLayerId } }
}

/** Move top-level entities to another layer. A block instance moves as one
 *  item (its members follow it). Entities on a locked layer, or a move onto a
 *  locked layer, are refused. */
export function moveEntitiesToLayer(sketch: Sketch, entityIds: readonly string[], layerId: string): SketchLayerEdit {
  const target = findSketchLayer(sketch, layerId)
  if (!target) return { ok: false, message: `No layer "${layerId}" in this sketch.` }
  if (target.locked) return { ok: false, message: `Layer "${target.name}" is locked.` }
  const ids = new Set(entityIds)
  const moving = sketch.entities.filter((e) => ids.has(e.id))
  if (moving.length !== ids.size) {
    return { ok: false, message: 'Only top-level sketch items can move to another layer.' }
  }
  const lockedFrom = moving
    .map((e) => findSketchLayer(sketch, entityLayerId(sketch, e)))
    .find((l) => l?.locked)
  if (lockedFrom) return { ok: false, message: `Layer "${lockedFrom.name}" is locked.` }
  return {
    ok: true,
    sketch: { ...sketch, entities: sketch.entities.map((e) => (ids.has(e.id) ? { ...e, layerId } : e)) },
  }
}

/** Make a layer current (where new entities land). */
export function setCurrentSketchLayer(sketch: Sketch, layerId: string): SketchLayerEdit {
  if (!sketchHasLayer(sketch, layerId)) return { ok: false, message: `No layer "${layerId}" in this sketch.` }
  return { ok: true, sketch: { ...sketch, currentLayerId: layerId } }
}

// ---- groups ------------------------------------------------------------------------------------

/** A group is a named list of top-level entity ids; it may span layers (ruling 3). */
export function createSketchGroup(sketch: Sketch, group: SketchGroup): SketchLayerEdit {
  if ((sketch.groups ?? []).some((g) => g.id === group.id)) {
    return { ok: false, message: `This sketch already has a group with id "${group.id}".` }
  }
  if (group.memberIds.length === 0) return { ok: false, message: 'A group needs at least one item.' }
  const present = new Set(sketch.entities.map((e) => e.id))
  const missing = group.memberIds.filter((id) => !present.has(id))
  if (missing.length > 0) return { ok: false, message: `Not in this sketch: ${missing.join(', ')}.` }
  return { ok: true, sketch: { ...sketch, groups: [...(sketch.groups ?? []), { ...group, memberIds: [...group.memberIds] }] } }
}

/** Delete a group. Its members stay where they are. */
export function deleteSketchGroup(sketch: Sketch, groupId: string): SketchLayerEdit {
  if (!(sketch.groups ?? []).some((g) => g.id === groupId)) {
    return { ok: false, message: `No group "${groupId}" in this sketch.` }
  }
  return { ok: true, sketch: { ...sketch, groups: (sketch.groups ?? []).filter((g) => g.id !== groupId) } }
}

// ---- lock --------------------------------------------------------------------------------------

/** The locked layer an edit from `before` to `after` would change, or null when
 *  the edit only touches unlocked layers. An entity counts as changed when it
 *  was added, removed or rewritten (by reference) on a locked layer, or moved
 *  onto/off one. Checked on every edit, not only when the sketch opens. */
export function lockedLayerTouched(before: Sketch, after: Sketch): SketchLayer | null {
  // A sketch without `layers` (old shape, ADR-0040) has no locked layer to guard.
  const locked = new Map((after.layers ?? []).filter((l) => l.locked).map((l) => [l.id, l]))
  if (locked.size === 0) return null
  const prev = new Map(before.entities.map((e) => [e.id, e]))
  const seen = new Set<string>()
  for (const e of after.entities) {
    seen.add(e.id)
    const old = prev.get(e.id)
    if (old === e || (old && sameEntity(old, e))) continue
    const now = locked.get(entityLayerId(after, e))
    if (now) return now
    if (old) {
      const was = locked.get(entityLayerId(before, old))
      if (was) return was
    }
  }
  for (const old of before.entities) {
    if (seen.has(old.id)) continue
    const was = locked.get(entityLayerId(before, old))
    if (was) return was
  }
  return null
}

function sameEntity(a: SketchEntity, b: SketchEntity): boolean {
  // Stamping a layer on an entity that had none is not an edit.
  const strip = (e: SketchEntity) => JSON.stringify({ ...e, layerId: undefined })
  return (a.layerId === b.layerId || a.layerId === undefined) && strip(a) === strip(b)
}

// ---- Finish bake -------------------------------------------------------------------------------

/** One sketch layer's bake: the 2D layer it writes (same id) and its loops. */
export interface SketchLayerBake {
  layer: SketchLayer
  result: BakeResult
}

/** Bake every VISIBLE layer of a sketch on its own. Top-level entities are
 *  filtered by layer BEFORE block expansion, so a block's members land on the
 *  instance's layer (owner ruling 1). Every constraint is kept: a coincident
 *  through an entity on another layer still joins two curves of this one, the
 *  same as it did in the whole-sketch bake. A hidden layer bakes nothing
 *  (ruling 2: it stays out of Toolpath). */
export function bakeSketchLayers(sketch: Sketch, opts: Omit<BakeOptions, 'layerId'> = {}): SketchLayerBake[] {
  return sketch.layers
    .filter((layer) => layer.visible && layer.reference !== true)
    .map((layer) => ({
      layer,
      result: bakeSketch({ ...sketch, entities: entitiesOnLayer(sketch, layer.id) }, { ...opts, layerId: layer.id }),
    }))
}

/** The 2D layer record a sketch layer writes at Finish: same id, same name and
 *  colour, merged over the part's existing record so its other fields (frame,
 *  provenance, lock) survive. */
export function sketchLayerAs2D(layer: SketchLayer, existing?: Layer2D): Layer2D {
  return {
    ...(existing ?? {}),
    id: layer.id,
    name: layer.name,
    color: layer.color,
    visible: true,
  }
}

/** Every loop of a bake, in layer order. */
export function bakedLoops(bakes: readonly SketchLayerBake[]): Loop2D[] {
  return bakes.flatMap((b) => b.result.loops)
}

// ---- part-level bookkeeping --------------------------------------------------------------------

/** The stored sketch of a part that holds this layer, if any. */
export function sketchHoldingLayer<T extends Pick<Sketch, 'layers'>>(sketches: readonly T[] | undefined, layerId: string): T | undefined {
  return sketches?.find((sk) => sketchHasLayer(sk, layerId))
}

/** A sketch with one layer (and the entities on it) removed - the part's 2D
 *  layer of that id was deleted. Null when no layer would remain. */
export function removeLayerFromSketch(sketch: Sketch, layerId: string): Sketch | null {
  if (!sketchHasLayer(sketch, layerId)) return sketch
  const layers = sketch.layers.filter((l) => l.id !== layerId)
  if (layers.length === 0) return null
  const gone = new Set(sketch.entities.filter((e) => entityLayerId(sketch, e) === layerId).map((e) => e.id))
  return {
    ...dropRemovedEntityRefs(sketch, gone),
    layers,
    currentLayerId: sketch.currentLayerId === layerId ? layers[0].id : sketch.currentLayerId,
  }
}

/** The document without the `gone` entities and without every reference to
 *  them, read through the repo's one reference authority (refIds.ts): a
 *  constraint or dimension naming a removed entity goes with it (a dangling
 *  hard reference makes the whole document unsolvable), a surviving offset
 *  drops its link to a removed source (its geometry stays), and a pattern that
 *  names a removed entity is dropped (its surviving copies stay as ordinary
 *  entities, as Break leaves them). Entities on the remaining layers are never
 *  removed here. */
function dropRemovedEntityRefs(sketch: Sketch, gone: ReadonlySet<string>): Sketch {
  if (gone.size === 0) return sketch
  const named = (ids: readonly string[]) => ids.some((id) => gone.has(id))
  return {
    ...sketch,
    entities: sketch.entities
      .filter((e) => !gone.has(e.id))
      .map((e) => (named(offsetSourceRefIds(e)) ? { ...e, offsetLink: undefined } : e)),
    constraints: sketch.constraints.filter((c) => !named(constraintRefIds(c))),
    dimensions: sketch.dimensions.filter((d) => !named(dimensionRefIds(d))),
    groups: sketch.groups?.map((g) => ({ ...g, memberIds: g.memberIds.filter((id) => !gone.has(id)) }))
      .filter((g) => g.memberIds.length > 0),
    ...(sketch.patterns
      ? { patterns: sketch.patterns.filter((p) => !named([...patternGoverningIds(p), ...p.members.map((m) => m.id)])) }
      : {}),
  }
}

/** Rewrite every layer id of a sketch (a part copied with fresh 2D layer ids). */
export function remapSketchLayerIds(sketch: Sketch, remap: (id: string) => string): Sketch {
  return {
    ...sketch,
    layers: sketch.layers.map((l) => ({ ...l, id: remap(l.id) })),
    currentLayerId: remap(sketch.currentLayerId),
    entities: sketch.entities.map((e) => (e.layerId === undefined ? e : { ...e, layerId: remap(e.layerId) })),
  }
}

/** The one-layer document of a single layer: that layer, its entities, the
 *  constraints and dimensions among them. Used where one layer leaves the
 *  sketch as a document of its own (promote to a model item). */
export function removeOtherSketchLayers(sketch: Sketch, layerId: string): Sketch | undefined {
  const layer = findSketchLayer(sketch, layerId)
  if (!layer) return undefined
  let out: Sketch | null = sketch
  for (const other of sketch.layers) {
    if (other.id === layerId || out === null) continue
    out = removeLayerFromSketch(out, other.id)
  }
  if (out === null) return undefined
  // removeLayerFromSketch already dropped every reference to the other
  // layers' entities, so the one-layer document holds none.
  return { ...out, currentLayerId: layerId }
}
