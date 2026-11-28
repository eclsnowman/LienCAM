// Spec L3-L5/L7: clearance is a physical purpose, never an operation-family knob.
// This dependency-free leaf is also read by the legacy emitters and defaults.
export type StandoffId = 'material_top' | 'standing_stock' | 'cleared_floor' | 'peck_reapproach' | 'sliver_hover' | 'link_hop' | 'finished_surface'

export interface StandoffRow {
  readonly id: StandoffId
  /** mm above the proven surface, or radial gap from standing stock. */
  readonly valueMm: number
  readonly reason: string
  readonly usedBy: string
}

export const STANDOFFS: Readonly<Record<StandoffId, StandoffRow>> = Object.freeze({
  material_top: Object.freeze({
    id: 'material_top', valueMm: 0.5,
    reason: 'Positive air over a proven complete material top (H1, S1). Shared by roughing and finishing.',
    usedBy: 'Adaptive 3D, raster/Waterline approach and exit, unknown-field envelope fallback',
  }),
  standing_stock: Object.freeze({
    id: 'standing_stock', valueMm: 1,
    reason: 'Real gap from remaining stock (L3); rough low-flight headroom includes chips and stock-model uncertainty.',
    usedBy: 'Shared swept-stock lateral envelope and Adaptive 3D low travel',
  }),
  cleared_floor: Object.freeze({
    id: 'cleared_floor', valueMm: 0.3,
    reason: 'Default floor hop (L4); the operation floorHopMm setting overrides it, never Feed Height (L5).',
    usedBy: 'Every cleared-floor hop, operation defaults and link schemas',
  }),
  finished_surface: Object.freeze({
    id: 'finished_surface', valueMm: 0.127,
    reason: 'Finish microhop (owner 11-18 seed 0.1-0.13 mm, F1b): between neighbouring finish passes the bare cutter rides the surface; only where real stock blocks that ride does it clear the highest part or stock under its line by this much.',
    usedBy: 'Shared finish transition (finishHop.ts): Parallel, Scallop, Spiral, Pencil, Waterline, Steep and Shallow',
  }),
  peck_reapproach: Object.freeze({
    id: 'peck_reapproach', valueMm: 0.5,
    reason: 'G83 rapid re-approach above the previous peck; chip-clearing cycle geometry, not a lateral link.',
    usedBy: 'Drill peck re-approach',
  }),
  link_hop: Object.freeze({
    id: 'link_hop', valueMm: 1,
    reason: 'P1-LINK-LADDER (D13; owner guidance v1 11-11): a link that cannot stay down hops this far above the highest stock top under its line, the blank as loaded included, before any plane. Tune here only.',
    usedBy: 'Shared non-cutting link ladder over unmachined stock (every family)',
  }),
  sliver_hover: Object.freeze({
    id: 'sliver_hover', valueMm: 2,
    reason: 'Adaptive corridor proof admits bounded residual slivers; retain its hover until that proof is replaced (S1).',
    usedBy: 'Adaptive 2D/3D shared clearing-engine micro-lift',
  }),
})

export function standoffMm(id: StandoffId): number {
  return STANDOFFS[id].valueMm
}
