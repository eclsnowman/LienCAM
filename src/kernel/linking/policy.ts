// These entries describe decisions; they are NOT runtime feature switches.
// Spec H3 removes inert operator selectors. Actual link choice is proved and
// priced in nonCuttingLink.ts; clearance values live only in standoffs.ts (L7).
export const LINKING_POLICY = Object.freeze({
  policy_mapping: 'automatic',
  standoffs: 'shared_by_purpose',
  roles: 'ir_8_mapped',
  keepdown_proof: 'per_operation',
  ride_feed: 'fast_2d_cutting_3d',
  rest_aware: 'finishes_3d_only',
  finish_linker_3d: 'per_family',
} as const)

export type LinkingPolicy = typeof LINKING_POLICY

/** Disposition of the historical MD-60..66 alternatives, not unimplemented controls. */
export const LINKING_POLICY_DECISIONS: Readonly<Record<keyof LinkingPolicy, {
  readonly id: string; readonly decision: string
}>> = Object.freeze({
  policy_mapping: { id: 'MD-60', decision: 'Remove retractType and transitionType (H3). L1/L2 choose by proof and machine time; a user ceiling cannot veto a necessary safety lift.' },
  standoffs: { id: 'MD-61', decision: 'Use one table by physical purpose (L7). Proven-top gap is 0.5 mm in both 3D lanes; floor hop stays 0.3 mm (L4/L5).' },
  roles: { id: 'MD-62', decision: 'Retain role mapping. Renaming IR roles does not establish a faster or safer path; entry/exit role work belongs to P1-D (E4).' },
  keepdown_proof: { id: 'MD-63', decision: 'Retain family adapters and their additional proof. Shared swept-stock choice remains authoritative; replacing all proof contracts belongs to P1-E (S1).' },
  ride_feed: { id: 'MD-64', decision: 'Retain authored feed semantics. Shared non-cutting candidates already price rapid travel; do not globally promote cutting-role rides without whole-move proof (L3/S1).' },
  rest_aware: { id: 'MD-65', decision: 'Retain postprocessors. Extending stock-aware demotion to every cutting move requires P1-E stock acceptance proof (L3/S1).' },
  finish_linker_3d: { id: 'MD-66', decision: 'Retain raster and Waterline candidate adapters; both use shared non-cutting proof/choice. Do not replace profile entries with raster entries (E3/E4).' },
})
