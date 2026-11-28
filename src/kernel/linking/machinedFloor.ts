import type { LinearSweep } from './runtime'

export interface MachinedFloorProof {
  cellMm: number
  cutterDiameter: number
  paddedDiameter: number
  retractZ: number
  allowLocalRoof?: boolean
  /** Live preceding cuts against the immutable loaded-stock ceiling, with no
   * tolerance subtracted from that ceiling. Unknown stock is not machined. */
  machinedSurface(diameter: number): boolean
  /** Exact roof + link_hop <= flight Z (capped at Retract), no contact epsilon. */
  roofAtOrBelow(z: number): boolean
}

/** L3 / LK1: a low flight needs a machined footprint or the full raw-stock roof
 * hop. Fine finish fields separate the cutter footprint from the wall-gap
 * annulus; coarse fields require the entire padded footprint to be machined.
 * Queries read the caller's live stock, so the grader can replay independently. */
export function overMachinedFloor(move: LinearSweep, proof: MachinedFloorProof): boolean {
  const z = Math.min(move.z0, move.z1)
  return proof.allowLocalRoof === true || z >= proof.retractZ ||
    proof.machinedSurface(proof.cellMm <= 0.05 ? proof.cutterDiameter : proof.paddedDiameter) ||
    proof.roofAtOrBelow(z)
}
