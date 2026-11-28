// Beta QA 11-27: Find holes lands each hole as a lone circle typed 'contour'. A new Contour on those
// circles started on Outside, the side it starts on for any loop, so it cut a ring outside every hole
// through the plate (fix_plate_holes.step: a 6 mm cutter out to 8 mm from each centre, top to bottom).
// The owner (11-27): the side starts on what the geometry says, and the person can always flip it.
// Loops that are all holes start on Inside, all outlines on Outside. P4-143: a mix (All loops on a
// part: its outline, pocket walls, islands and holes) starts on Auto, each loop on its own side
// (src/lib/cam/contourSide.ts).
import type { ImportedGeometry, Loop2D } from '../../types'
import { readPartLoops, type SidePart } from '../cam/contourSide'
import type { ContourLoopReading } from '../cam/types'

/** The side a closed Contour on these loops starts on, or undefined when the geometry has no closed
 *  loop to judge by (the side is left as it is). `loopIds` empty means every closed loop (All loops). */
export function contourSideDefault(
  geometry: Pick<ImportedGeometry, 'loops' | 'layers2d'> & Partial<Pick<ImportedGeometry, 'type' | 'boundingBox'>> | undefined,
  loopIds: readonly string[],
): 'outer' | 'inner' | 'auto' | undefined {
  if (!geometry) return undefined
  const picked = new Set(loopIds)
  const all = (geometry.loops ?? []) as Loop2D[]
  const loops = all.filter(loop => loop.closed && (picked.size === 0 || picked.has(loop.id)))
  if (loops.length === 0) return undefined
  const reading = readPartLoops(geometry as SidePart)
  const sides = new Set(loops.map(loop => reading.get(loop.id)?.side ?? (loop.type === 'hole' ? 'inner' : 'outer')))
  return sides.size === 1 ? [...sides][0] : 'auto'
}

/** P4-143: each loop's reading over these parts (each part read on its own), for the Contour worker:
 *  the side Auto cuts it on, the floor it stops at (WCS-relative, as loopBottoms) and whether the
 *  person is told its depth is unproven. */
export function contourLoopReadings(
  parts: readonly ImportedGeometry[], wcsOriginZ: number,
): Record<string, ContourLoopReading> {
  const readings: Record<string, ContourLoopReading> = {}
  for (const part of parts) {
    for (const [id, read] of readPartLoops(part as unknown as SidePart)) {
      readings[id] = {
        side: read.side,
        ...(read.floorZ !== undefined ? { floorWcs: read.floorZ + (part.position?.z ?? 0) - wcsOriginZ } : {}),
        ...(read.unsure ? { unsure: true as const } : {}),
      }
    }
  }
  return readings
}

/** P4-143: the pocket floors (WCS Z, highest first) Side Auto stops these loops at above the end of
 *  cut (`bottomWcs`), and whether every loop stops at one (then the lowest floor is the bottom the
 *  cut reaches). `loopIds` empty means every closed loop. For the card's Heights line. */
export function contourAutoFloors(
  part: ImportedGeometry, loopIds: readonly string[], wcsOriginZ: number, bottomWcs: number,
): { floors: number[]; every: boolean } {
  const readings = contourLoopReadings([part], wcsOriginZ)
  const picked = loopIds.length > 0 ? loopIds : (part.loops ?? []).filter(l => l.closed).map(l => l.id)
  const floors = new Set<number>()
  let every = picked.length > 0
  for (const id of picked) {
    const floor = readings[id]?.floorWcs
    if (floor !== undefined && floor > bottomWcs + 1e-6) floors.add(Math.round(floor * 1000) / 1000)
    else every = false
  }
  return { floors: [...floors].sort((a, b) => b - a), every }
}
