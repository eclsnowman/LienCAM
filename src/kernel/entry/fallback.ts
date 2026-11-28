// Owner 2026-11-13: only an operator-selected Plunge may enter solid stock vertically.
// Candidates must prove their complete cutter sweep, including the descent shaft.
// Pure: the operator-facing report of a switched entry lives in src/kernel/notices/entryReport.ts.
export const AUTOMATIC_ENTRY_ORDER = ['helix', 'ramp', 'side', 'void'] as const
export type AutomaticEntryKind = typeof AUTOMATIC_ENTRY_ORDER[number]

export function entryFallback<T>(candidates: Partial<Record<AutomaticEntryKind, () => T | null>>):
  { kind: AutomaticEntryKind; value: T } | null {
  for (const kind of AUTOMATIC_ENTRY_ORDER) {
    const value = candidates[kind]?.()
    if (value != null) return { kind, value }
  }
  return null
}

/** The one remedy every skipped entry names (shared with the per-operation report in kernel/notices/entryReport). */
export const ENTRY_SKIP_ADVICE = 'no room for a helix or ramp; choose Plunge entry if your end mill is center-cutting, or use a smaller tool'

export function entrySkipMessage(region: string): string {
  return `${region}: not cut - ${ENTRY_SKIP_ADVICE}.`
}

export interface RampPoint { x: number; y: number; z: number }

/** A family's proved entry path, at or above its intended cutting surface.
 * Kept off the move record so geometry fingerprints and serialized IR stay stable. */
export const AUTOMATIC_ENTRY_PATHS=new WeakMap<object,{points:readonly RampPoint[];tanAngle:number}>()

/** A bounded zigzag on an already validated cutter-centre path. Every leg follows
 * its vertices, stays above the target surface, and returns to the first point.
 * Build before emitting: a degenerate path or exhausted budget returns no motion. */
export function zigzagEntry(path: readonly RampPoint[], fromZ: number, tanAngle: number,
  maxMoves = 10000): RampPoint[] | null {
  if (path.length < 2 || !(tanAngle > 0) || !Number.isFinite(tanAngle)) return null
  // A large trochoidal program is not an entry path: use a bounded prefix,
  // preserving every vertex and interpolating only on its final edge. The
  // interpolated vertex is not a surface sample: a linear z would sit under a
  // convex surface between the two samples, so it stays at the higher end.
  const prefix:RampPoint[]=[path[0]]
  let prefixLength=0
  for(let i=1;i<path.length;i++) {
    const a=path[i-1],b=path[i],edge=Math.hypot(b.x-a.x,b.y-a.y)
    if(prefixLength+edge>20) {
      const t=(20-prefixLength)/edge
      prefix.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:Math.max(a.z,b.z)})
      break
    }
    prefix.push(b);prefixLength+=edge
  }
  path=prefix
  let length = 0
  for (let i = 1; i < path.length; i++) length += Math.hypot(path[i].x-path[i-1].x, path[i].y-path[i-1].y)
  // Below the common helix diameter floor this is a wobbling plunge too.
  if (!(length >= 0.4)) return null
  const bottom = Math.min(...path.map(p => p.z))
  let legs = Math.max(2, Math.ceil(Math.max(0, fromZ-bottom) / (length*tanAngle)))
  if (legs % 2) legs++
  if (legs*(path.length-1) > maxMoves) return null
  const slope = Math.max(0, fromZ-bottom)/(legs*length)
  const out: RampPoint[] = []
  let walked = 0, previous = path[0]
  for (let leg = 0; leg < legs; leg++) {
    for (let k = 1; k < path.length; k++) {
      const p = path[leg%2 === 0 ? k : path.length-1-k]
      walked += Math.hypot(p.x-previous.x,p.y-previous.y)
      out.push({ x:p.x,y:p.y,z:Math.max(p.z,fromZ-slope*walked) })
      previous = p
    }
  }
  out[out.length-1] = {...path[0]}
  return out
}
