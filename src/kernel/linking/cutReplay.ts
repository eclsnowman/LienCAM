import type { CutterSpec, LinearSweep } from './runtime'

/** Batch only contiguous, same-Z, same-direction collinear cutting edges.
 * This changes stock-query work, never the emitted program. Call flush before
 * every stock query/snapshot; a pending cut earns no clearance until then.
 */
export function createCutReplay(remove: (move: LinearSweep) => void, batchHorizontal: boolean) {
  let pending: LinearSweep | undefined
  const flush = () => {if(pending) {remove(pending);pending=undefined}}
  const cut = (move: LinearSweep) => {
    if(!batchHorizontal) {remove(move);return}
    const a=pending
    if(a && a.x1===move.x0 && a.y1===move.y0 && a.z1===move.z0
      && a.z0===a.z1 && move.z0===move.z1) {
      const dx=a.x1-a.x0,dy=a.y1-a.y0,ex=move.x1-move.x0,ey=move.y1-move.y0
      if(dx*ey-dy*ex===0 && dx*ex+dy*ey>=0) {
        pending={...a,x1:move.x1,y1:move.y1};return
      }
    }
    flush()
    pending={...move}
  }
  return {cut,flush}
}

/**
 * P1 D8 (S1): the cutter a proof-only stock replay removes with, so that no
 * column top drops below the real stock anywhere in its cell. On a field
 * coarser than 0.05 mm the cutter shrinks by the cell half-diagonal about the
 * same centre: a ball's tip rises by that amount (`lift`). Fine fields replay
 * the real cutter.
 */
export function underRemovingReplay(cutter: CutterSpec, cell: number): { cutter: CutterSpec; lift: number } {
  const margin = cell > 0.05 ? cell * Math.SQRT1_2 : 0;
  if (margin === 0) return { cutter, lift: 0 };
  const diameter = Math.max(1e-3, cutter.diameter - 2 * margin);
  if (cutter.kind === 'bull') {
    // Shrinking the flat core moves the corner profile inward by the margin.
    // Near full radius the corner must shrink too; raise its tip to retain the
    // corner's centre height, as for a ball, so the proof still under-removes.
    const cornerRadius = Math.min(cutter.cornerRadius, diameter / 2);
    return { cutter: { ...cutter, diameter, cornerRadius }, lift: cutter.cornerRadius - cornerRadius };
  }
  return { cutter: { ...cutter, diameter }, lift: cutter.kind === 'ball' ? margin : 0 };
}
