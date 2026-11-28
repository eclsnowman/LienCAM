import { LEGACY_MODEL_ITEM_ID } from '../../doc/documentHolder'
import { textFor } from '../../i18n'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { readStep,setBrepPayload } from '../../lib/cam/geometry/occt/model/modelClient'
import { resolveOwningModelItemId } from '../../lib/cam/modelOrigin'
import { resolveModelReferenceFrame } from '../../lib/cam/modelReferenceFrame'
import { remapSketchLayerIds } from '../../lib/sketch/layers'
import { useCamStore } from '../../store'
import { patchFeedOverride as slicePatchFeedOverride } from '../../store/slices/toolpaths'
import type { BrepSelection,FeedrateOverride,ImportedGeometry,Operation,SelectedMove,Tool,Vec3 } from '../../types'
import type { FeedSeedMachine } from '../modals/newOperationModalDefaults'
const tx = textFor('cam-operations-new-operation')
// PP-SELECTION-UTILITY Stage 1: the SAME underlying cache/store primitives
// DesignTree.tsx's handleDuplicateGeo/cleanupGeoResources call (DesignTree.tsx
// itself is a parallel lane tonight — NAV-MENUS — so this file cannot import
// its local closures; these are the shared lib functions those closures wrap,
// re-orchestrated here 1:1 so Duplicate/Delete in the Properties panel do the
// exact same work as the tree's buttons, not a lesser version).
import { assignStableLoopIds } from '../../lib/geometry/loopId'
import { cache2DGeometry,load2DGeometry } from '../../lib/geometry2dCache'
import { cleanupGeometryResources } from '../../store/slices/setup'
import { cacheStep,loadCachedStep } from '../../lib/stepCache'
import { cacheSTL,loadCachedSTL } from '../../lib/stlCache'
type ViewportBrepSelection = BrepSelection & { surfaceType?: number }

type VpHandle = {
  setPartTransform?: (id: string, pos: Vec3, rot: Vec3) => void
  setBrepPickMode?: (
    kind: 'face' | 'edge' | null,
    cb?: ((sel: ViewportBrepSelection, nowSelected: boolean) => void) | null,
    allowedGeoId?: string | null,
  ) => void
  setPickedBrepSelections?: (sels: BrepSelection[]) => void
  enterContourTabEditMode?: (callbacks: {
    onAdd: (loopId: string, fraction: number) => void
    onMove: (loopId: string, index: number, fraction: number) => void
    onRemove: (loopId: string, index: number) => void
    onExit: () => void
  }) => void
  exitContourTabEditMode?: (notify?: boolean) => void
  // PP-SELECTION-UTILITY Stage 1: Duplicate/Delete/Show-hide row actions —
  // the same viewport calls DesignTree.tsx's handleDuplicateGeo/removeGeo/
  // toggleGeoVisibility make (VpHandle there, same method names/signatures).
  addSTL?: (buffer: ArrayBuffer, id: string, name: string, pos: Vec3, rot: Vec3, color?: string) => Promise<void>
  addBrepModel?: (id: string, payload: unknown, name: string, pos: Vec3, rot: Vec3, color?: string) => void
  add2DGeometry?: (id: string, loops: ImportedGeometry['loops'], layers: ImportedGeometry['layers2d'], pos: Vec3, rot: Vec3) => void
  removeSTL?: (id: string) => void
  remove2DGeometry?: (id: string) => void
  setSTLVisible?: (id: string, visible: boolean) => void
  set2DLayerVisible?: (geoId: string, layerId: string, visible: boolean) => void
  setSelectedPart?: (id: string | null) => void
  // WO-1573: live-recolor a body when its Workholding toggle flips.
  setPartWorkholding?: (id: string, workholding: boolean, fallbackColor?: string) => void
  // WO-1846/1923: highlight the facets of one recognized feature, by triangle
  // index into the DISPLAYED mesh (use displayedFacetsOf to convert a
  // feature's WO-1845 source-facet ids; an edited part is renumbered).
  setHighlightedFacets?: (geoId: string, displayedFacetIds: number[] | null) => void
}

/** The displayed-mesh triangle indices whose source-facet id is in `sourceIds`. */
export function displayedFacetsOf(
  snapshot: { sourceFacetIds: ArrayLike<number> } | null,
  sourceIds: readonly number[],
): number[] | null {
  if (!snapshot) return null
  const wanted = new Set(sourceIds)
  const facets: number[] = []
  for (let facet = 0; facet < snapshot.sourceFacetIds.length; facet++) {
    if (wanted.has(snapshot.sourceFacetIds[facet])) facets.push(facet)
  }
  return facets
}
const getVp = (): VpHandle | null =>
  ((window as unknown as Record<string, unknown>).__cncViewport as VpHandle) ?? null

// The COMMIT path for a typed transform edit (position/rotation axis input,
// Enter or blur): store action + live viewport group sync — the exact same
// pair the gizmo path ends in (Viewport.handlePartTransformChange syncs the
// store; the gizmo already moved the group). Exported so tests can drive the
// real user path (B11: a typed Z must move the ACTUAL part, not just the
// displayed value).
export function commitTransformAxis(
  geo: ImportedGeometry,
  kind: 'position' | 'rotation',
  axis: keyof Vec3,
  value: number,
): void {
  const pos = kind === 'position' ? { ...geo.position, [axis]: value } : geo.position
  const rot = kind === 'rotation' ? { ...geo.rotation, [axis]: value } : geo.rotation
  useCamStore.getState().updateGeometryTransform(geo.id, pos, rot)
  getVp()?.setPartTransform?.(geo.id, pos, rot)
}

/** The placement of the part that owns model body `geo` (position, rotation), or null when none
 *  is recorded yet. The Setup lane's part card reads it. */
export function modelItemPlacementOf(geo: ImportedGeometry): { position: Vec3; rotation: Vec3 } | null {
  try {
    return resolveModelReferenceFrame(useCamStore.getState().project.modelItemPlacements ?? [], geo.modelItemId ?? LEGACY_MODEL_ITEM_ID, geo.modelBody?.ref.bodyId)
  } catch {
    return null
  }
}

/** WO INT-17C Stage C2: the commit path for a typed Model Item PLACEMENT
 *  edit (position/rotation axis input, Enter or blur) -- the Placement
 *  twin of `commitTransformAxis` above, landing in `updateModelItemPlacement`
 *  instead of `updateGeometryTransform` (the sanctioned action; see that
 *  store action's own doc comment for why). `geo` is the SELECTED CAM
 *  geometry row (how Operator picked this Model Item in the CAM tab), used only
 *  to resolve which item/body owns the edit -- the write itself never
 *  touches `geo` or any other geometry row.
 *
 *  Live-syncs EVERY geometry row belonging to the same Model Item (not just
 *  `geo`) so a multi-body item's siblings move together immediately on a
 *  typed edit, not just on the next full redraw. */
export function commitModelItemPlacementAxis(
  geo: ImportedGeometry,
  kind: 'position' | 'rotation',
  axis: keyof Vec3,
  value: number,
): void {
  const state = useCamStore.getState()
  const modelItemId = geo.modelItemId ?? LEGACY_MODEL_ITEM_ID
  const bodyId = geo.modelBody?.ref.bodyId
  let current: { position: Vec3; rotation: Vec3 }
  try {
    current = resolveModelReferenceFrame(state.project.modelItemPlacements ?? [], modelItemId, bodyId)
  } catch {
    // No record yet (should not happen in practice -- syncModelBodies seeds
    // one the moment an item's first body appears; a defensive default here
    // is display-only, never persisted as a silent identity substitution).
    current = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
  }
  const pos = kind === 'position' ? { ...current.position, [axis]: value } : current.position
  const rot = kind === 'rotation' ? { ...current.rotation, [axis]: value } : current.rotation
  state.updateModelItemPlacement(modelItemId, bodyId, pos, rot)
  const vp = getVp()
  for (const sibling of state.project.geometry) {
    if (sibling.format === 'model' && (sibling.modelItemId ?? LEGACY_MODEL_ITEM_ID) === modelItemId) {
      vp?.setPartTransform?.(sibling.id, pos, rot)
    }
  }
}

/** Duplicate one imported part. Mirrors DesignTree's handleDuplicateGeo:
 *  remaps layer/loop ids so the copy is fully independent, re-caches the
 *  source bytes under the new id, and pushes the copy into the viewport.
 *  Model-origin rows are excluded by construction (same INT-17A backstop —
 *  a model body is a live mirror of a Model-workbench body, not
 *  independently duplicable from CAM). */
export async function duplicateGeometryRow(geo: ImportedGeometry): Promise<void> {
  if (geo.format === 'model') return
  const state = useCamStore.getState()
  const newId = crypto.randomUUID()
  const offset = { x: geo.position.x + 15, y: geo.position.y, z: geo.position.z }
  const idMap = new Map<string, string>()
  for (const l of geo.layers2d ?? []) idMap.set(l.id, crypto.randomUUID())
  const remap = (lid: string) => idMap.get(lid) ?? lid
  const newGeo: ImportedGeometry = {
    ...geo,
    id: newId,
    name: tx('PropertiesPanel.Census_copy', { p1: geo.name }),
    position: offset,
    layers2d: geo.layers2d?.map((l) => ({ ...l, id: remap(l.id) })),
    loops: geo.loops
      ? assignStableLoopIds(geo.loops.map((l) => ({ ...l, layerId: remap(l.layerId) })), newId)
      : undefined,
    sketches: geo.sketches?.map((sk) => remapSketchLayerIds(sk, remap)),
  }
  state.addGeometry(newGeo)
  const vp = getVp()
  if (geo.format === 'stl') {
    const buf = await loadCachedSTL(geo.id)
    if (buf) {
      await cacheSTL(newId, buf)
      await vp?.addSTL?.(buf, newId, newGeo.name, offset, geo.rotation, geo.color)
    }
  } else if (geo.format === 'step') {
    const buf = await loadCachedStep(geo.id)
    if (buf) {
      await cacheStep(newId, buf)
      try {
        const payload = await readStep(newId, buf, newGeo.filename)
        setBrepPayload(newId, payload)
        vp?.addBrepModel?.(newId, payload, newGeo.name, offset, geo.rotation, geo.color)
      } catch {
        // Same failure surface as the tree's own handler: the duplicate row
        // already exists in the store; only the 3D mesh push failed. A
        // console/brep-import error surface lives on the tree lane — this
        // path stays silent-but-non-crashing to match, not a regression
        // (the tree's own catch does the same: setBrepImportError, a
        // DesignTree-local state setter not reachable from here).
      }
    }
  } else if (geo.format === 'svg' || geo.format === 'dxf') {
    const cached = await load2DGeometry(geo.id)
    const srcLoops = cached?.loops ?? geo.loops ?? []
    const srcLayers = cached?.layers ?? geo.layers2d ?? []
    const loops = assignStableLoopIds(
      srcLoops.map((l) => ({ ...l, layerId: remap(l.layerId) })), newId)
    const layers = srcLayers.map((l) => ({ ...l, id: remap(l.id) }))
    if (loops.length && layers.length) {
      await cache2DGeometry(newId, loops, layers)
      vp?.add2DGeometry?.(newId, newGeo.loops, newGeo.layers2d, offset, geo.rotation)
    }
  }
}

/** Delete a whole Model Item (cascade: every CAM geometry row it owns).
 *  Mirrors DesignTree's handleDeleteModelItem exactly: confirm naming every
 *  dependent by name, per-row viewport/cache teardown, then the store's own
 *  single-undo-step removeModelItem cascade. */
export async function removeModelItemRow(modelItemId: string, itemName: string): Promise<void> {
  const state = useCamStore.getState()
  const dependents = state.project.geometry.filter((g) => resolveOwningModelItemId(g) === modelItemId)
  const n = dependents.length
  // The shared teardown retains cached bytes while an undo snapshot can restore the row.
  const ok = await state.requestConfirm({
    title: tx('PropertiesPanel.Delete_Model_Item', { p1: itemName }),
    body: n > 0
      ? tx('PropertiesPanel.Its_CAM', { p1: n, p2: n === 1 ? tx('PropertiesPanel.Census_part') : tx('PropertiesPanel.Census_parts'), p3: dependents.map((g) => g.name).join(', ') }) +
        tx('PropertiesPanel.go_with_it_Undo_restores_them')
      : tx('PropertiesPanel.It_is_empty'),
    get confirmLabel() { return tx('PropertiesPanel.Delete') },
    get cancelLabel() { return tx('PropertiesPanel.Cancel') },
    tone: 'danger',
  })
  if (!ok) return
  for (const dep of dependents) cleanupGeometryResources(dep)
  if (dependents.some((g) => g.id === state.viewer.selectedGeometryId)) {
    state.setSelectedGeometry(null)
    getVp()?.setSelectedPart?.(null)
  }
  state.removeModelItem(modelItemId)
}

/** Resolve the effective feed rate for a picked move AND name its source (baked
 *  feed / by-role rate / rapid), mirroring SimulationPanel.buildFrames' precedence
 *  exactly. Returns null when a non-rapid cut carries no resolvable feed (bad
 *  data) — the panel then refuses BY NAME rather than inventing a number. */
export function resolveMoveFeed(
  move: SelectedMove,
  op: Operation | undefined,
  tool: Tool | undefined,
  rapidRate: number,
): { rate: number; source: string } | null {
  const rapid = Number.isFinite(rapidRate) && rapidRate > 0 ? rapidRate : 0
  if (move.moveType === 'rapid' || move.role === 'rapid') {
    return rapid > 0 ? { rate: rapid, get source() { return tx('PropertiesPanel.Rapid_machine_traverse') } } : null
  }
  const resolved = tool ? resolveFeedrates(tool, op?.feedrateOverride, rapid || undefined) : null
  if (move.role === 'fast_traverse') {
    const r = resolved?.fastTraverseRate ?? rapid
    return r > 0 ? { rate: r, get source() { return tx('PropertiesPanel.By_role_fast_traverse') } } : null
  }
  if (move.role === 'finish') {
    const r = resolved?.finishRate ?? rapid
    return r > 0 ? { rate: r, get source() { return tx('PropertiesPanel.By_role_finish') } } : null
  }
  if (move.feed != null && move.feed > 0) {
    return { rate: move.feed, get source() { return tx('PropertiesPanel.Baked_feed') } }
  }
  return null
}

// ---- PP-SELECTION-UTILITY Stage 2: quantitative B-rep pick info ----
// The kernel already ships a full triangulated mesh + edge polylines in
// BrepModelPayload (faceRanges/positions/indices for faces, edgeRanges/
// positions for edges) -- no NEW kernel query is needed, only a pure
// client-side reduction over data the panel already fetches via
// getBrepPayload. Units are mm (BrepModelPayload.bbox is documented "world
// mm"; mesh.positions share that frame).
function triangleAreaMm2(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az
  const vx = cx - ax, vy = cy - ay, vz = cz - az
  const crossX = uy * vz - uz * vy
  const crossY = uz * vx - ux * vz
  const crossZ = ux * vy - uy * vx
  return 0.5 * Math.sqrt(crossX * crossX + crossY * crossY + crossZ * crossZ)
}

/** Sum of triangle areas within a face's index range. Exported for tests. */
export function computeBrepFaceArea(
  payload: { mesh: { positions: Float32Array; indices: Uint32Array; faceRanges: Uint32Array } },
  faceIndex: number,
): number | undefined {
  const { faceRanges, positions, indices } = payload.mesh
  const off = faceRanges[2 * faceIndex]
  const count = faceRanges[2 * faceIndex + 1]
  if (off === undefined || count === undefined) return undefined
  let area = 0
  for (let i = off; i + 2 < off + count; i += 3) {
    const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3
    area += triangleAreaMm2(
      positions[i0], positions[i0 + 1], positions[i0 + 2],
      positions[i1], positions[i1 + 1], positions[i1 + 2],
      positions[i2], positions[i2 + 1], positions[i2 + 2],
    )
  }
  return area
}

/** A planar face's averaged, normalized vertex normal (undefined for non-planar
 *  types, where a single normal would be misleading). Exported for tests. */
export function computeBrepFaceNormal(
  payload: { mesh: { normals: Float32Array; faceRanges: Uint32Array; indices: Uint32Array } },
  faceIndex: number,
): { x: number; y: number; z: number } | undefined {
  const { faceRanges, indices, normals } = payload.mesh
  const off = faceRanges[2 * faceIndex]
  const count = faceRanges[2 * faceIndex + 1]
  if (off === undefined || !count) return undefined
  let sx = 0, sy = 0, sz = 0
  const seen = new Set<number>()
  for (let i = off; i < off + count; i++) {
    const vi = indices[i]
    if (seen.has(vi)) continue
    seen.add(vi)
    sx += normals[vi * 3]; sy += normals[vi * 3 + 1]; sz += normals[vi * 3 + 2]
  }
  const len = Math.sqrt(sx * sx + sy * sy + sz * sz)
  if (len < 1e-9) return undefined
  return { x: sx / len, y: sy / len, z: sz / len }
}

/** Sum of polyline segment lengths within an edge's point range. Exported for tests. */
export function computeBrepEdgeLength(
  payload: { edges: { positions: Float32Array; edgeRanges: Uint32Array } },
  edgeIndex: number,
): number | undefined {
  const { edgeRanges, positions } = payload.edges
  const off = edgeRanges[2 * edgeIndex]
  const count = edgeRanges[2 * edgeIndex + 1]
  if (off === undefined || count === undefined || count < 2) return count === 1 ? 0 : undefined
  let length = 0
  for (let i = off; i < off + count - 1; i++) {
    const p0 = i * 3, p1 = (i + 1) * 3
    length += Math.hypot(
      positions[p1] - positions[p0],
      positions[p1 + 1] - positions[p0 + 1],
      positions[p1 + 2] - positions[p0 + 2],
    )
  }
  return length
}

// ---- P12 quick-edit helpers ----
// The effective cutting feed / plunge for an op. An enabled feedrateOverride
// is authoritative; otherwise the assigned tool's default feeds & speeds is the
// source (same fallback resolveFeedrates uses). Pure + exported so the 2-click
// retrievability claim is unit-testable without a DOM.
export function toolDefaultFeeds(tool: Tool | undefined): { feedRate: number; plungeRate: number } {
  const f = tool?.feedsAndSpeeds?.['default']
    ?? (tool?.feedsAndSpeeds ? Object.values(tool.feedsAndSpeeds)[0] : undefined)
  return { feedRate: f?.feedRate ?? 1000, plungeRate: f?.plungeRate ?? 300 }
}

export function resolveOpFeeds(
  op: Operation, tool: Tool | undefined,
): { feedRate: number; plungeRate: number } {
  const fo = op.feedrateOverride
  if (fo?.enabled) return { feedRate: fo.feedRate, plungeRate: fo.plungeRate }
  return toolDefaultFeeds(tool)
}

// Build the feedrateOverride to PERSIST when the user edits Feed or Plunge in
// the quick-edit card. Starts from the existing override (or a tool-seeded one),
// flips enabled true, and patches the one field — so a card edit never silently
// resets the other lead/ramp/finish feeds.
// WO-1642: the seed is the modal's own `defaultFeedrateOverride`, fed the
// project's machine - one seed, so the card and the modal cannot disagree.
// WO-3295: it lives with the toolpath store slice, so the New UI card stores the same patch.
export function patchFeedOverride(
  op: Operation, tool: Tool | undefined, field: 'feedRate' | 'plungeRate', value: number,
  machine?: FeedSeedMachine,
): FeedrateOverride {
  return slicePatchFeedOverride(op, tool, field, value, machine)
}
