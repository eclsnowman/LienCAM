// M3 B11 (audit round 3, P2/P3): the Drill card finds the holes on a solid and picks them. "Find
// holes" lands the solid's holes as a derived layer (the store's deriveBrepLayer 'holes', the call
// the full editor's Detect holes makes), and ticks only the holes the drill fits. The holes show
// grouped by size, and "Pick in view" toggles single holes by clicking them in the viewport (the
// viewport's loop pick, which wins over a click on a drawn toolpath move).
import { useCamStore } from '../../store'
import type { HoleFeature, ImportedGeometry as Geometry } from '../../types'
export { holeFitsDrill, holesForDrill } from '../../store/slices/toolpaths'
import { findModelBores } from '../../store/slices/cardModelReferences'
import type { ModelBoreBinding } from '../../store/modelBoreAuthoring'

/** The holes the latest hole scan landed on the solid, each with its drillable loop. */
export function detectedHoles(geometry: Geometry | undefined): Required<Pick<HoleFeature, 'loopId' | 'diameter'>>[] {
  const setupId = useCamStore.getState().project.activeSetupId
  const layers = (geometry?.layers2d ?? []).filter(l => (l.holes?.length ?? 0) > 0 &&
    (!('machiningSetupId' in l) || l.machiningSetupId === setupId))
  const last = layers[layers.length - 1]
  if (!last) return []
  const loops = new Set((geometry?.loops ?? []).filter(l => l.layerId === last.id).map(l => l.id))
  return (last.holes ?? []).filter(h => h.loopId !== undefined && loops.has(h.loopId))
    .map(h => ({ loopId: h.loopId!, diameter: h.diameter }))
}

export interface HoleGroup {
  /** mm, rounded to 0.01 */
  readonly diameter: number
  readonly loopIds: readonly string[]
}

/** The holes by size, smallest first. */
export function holeGroups(holes: readonly { loopId: string; diameter: number }[]): HoleGroup[] {
  const by = new Map<number, string[]>()
  for (const h of holes) {
    const d = Math.round(h.diameter * 100) / 100
    by.set(d, [...(by.get(d) ?? []), h.loopId])
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([diameter, loopIds]) => ({ diameter, loopIds }))
}

/** Lands the solid's holes and returns them (the scan appends its layer last). */
export async function findHoles(geoId: string): Promise<ReturnType<typeof detectedHoles>> {
  await useCamStore.getState().deriveBrepLayer(geoId, 'holes')
  return detectedHoles(useCamStore.getState().project.geometry.find(g => g.id === geoId))
}

interface LoopPickViewport {
  setLoopPickMode?(callback: ((loopId: string, nowSelected: boolean) => void) | null, allowedGeoId?: string | null): void
  setPickedLoops?(loopIds: string[]): void
}
const viewport = (): LoopPickViewport | null => ((window as unknown as Record<string, unknown>).__cncViewport as LoopPickViewport | undefined) ?? null

/** Lights the picked holes in the view, as the full editor's loop list does. */
export function showPickedHoles(loopIds: readonly string[]): void {
  viewport()?.setPickedLoops?.([...loopIds])
}

/** Arms the viewport's loop pick on one solid: a click on a hole toggles it. Clicks on anything but
 *  one of `eligible` are put back as they were. Returns the call that disarms it, or null when no
 *  viewport can pick. */
export function startHolePick(solidId: string, eligible: readonly string[], picked: readonly string[], onPicked: (loopIds: string[]) => void): (() => void) | null {
  const vp = viewport()
  if (!vp?.setLoopPickMode) return null
  const allowed = new Set(eligible)
  const on = new Set(picked.filter(id => allowed.has(id)))
  let live = true
  vp.setPickedLoops?.([...on])
  vp.setLoopPickMode((loopId, nowSelected) => {
    if (!live) return
    if (!allowed.has(loopId)) { viewport()?.setPickedLoops?.([...on]); return }
    if (nowSelected) on.add(loopId)
    else on.delete(loopId)
    onPicked(eligible.filter(id => on.has(id)))
  }, solidId)
  return () => {
    if (!live) return
    live = false
    viewport()?.setLoopPickMode?.(null)
  }
}

// ---- WO-3388 slice 4: the Bore card's Find bores, as the window's Detect holes on a Bore ----

export type FoundBores =
  | { readonly loopIds: string[]; readonly binding?: ModelBoreBinding; readonly note?: string }
  | { readonly error: string }

/** Finds the bores on a part: on a modelled part the walls the Model kernel recognises (the
 *  window's model bore binding), on a STEP solid the cylinder layer the store lands
 *  (deriveBrepLayer 'bore-holes'). Every bore found is picked, as in the window. */
export async function findBores(geoId: string): Promise<FoundBores> {
  const geometry = useCamStore.getState().project.geometry.find(g => g.id === geoId)
  if (geometry?.type === 'model') {
    const found = await findModelBores(geoId)
    if ('error' in found) return found
    return { loopIds: (found.binding.targets ?? []).map(t => t.loop.id), binding: found.binding, ...(found.unsupported ? { note: found.unsupported } : {}) }
  }
  await useCamStore.getState().deriveBrepLayer(geoId, 'bore-holes')
  return { loopIds: detectedBores(useCamStore.getState().project.geometry.find(g => g.id === geoId), undefined).map(b => b.loopId) }
}

/** The bores found on the part, each with its size: a modelled part's from the draft's binding,
 *  a STEP solid's from its landed bore layers. */
export function detectedBores(geometry: Geometry | undefined, binding: ModelBoreBinding | undefined): { loopId: string; diameter: number }[] {
  if (geometry?.type === 'model') {
    if (!binding || binding.bodyId !== geometry.modelBody?.ref.bodyId) return []
    return (binding.targets ?? []).map(t => ({ loopId: t.loop.id, diameter: t.cylinder.diameter }))
  }
  return (geometry?.layers2d ?? []).filter(l => l.id.startsWith('bore_detect:'))
    .flatMap(l => (l.cylinders ?? []).filter(c => c.loopId !== undefined).map(c => ({ loopId: c.loopId!, diameter: c.diameter })))
}
