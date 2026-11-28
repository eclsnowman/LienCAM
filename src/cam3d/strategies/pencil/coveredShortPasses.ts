/**
 * P1-59: A SHORT PENCIL PIECE THAT ANOTHER PASS ALREADY CUTS IS NOT CUT AGAIN FROM THE AIR.
 *
 * Since P1-17 (DI4, #1580) the skeleton is cut edge by edge and a snapped edge is split where it jumps.
 * In a pocket corner the wall-floor loop runs into the corner and on through it; the corner's own short
 * skeleton edge snaps onto the same corner samples and comes out as a separate piece no longer than the
 * cutter (H-pocket: eight 0.6 mm pieces, one per corner, each within 0.05 mm of the loop's own corner
 * samples). The linker gave every piece a retract, a rapid and a full entry ramp: H-pocket Pencil went
 * from 2 retracts and 51 mm of rapid to 9 and 320 mm, cycle 138 -> 183 s.
 *
 * A pass no longer than `maxLengthMm` whose every sample lies within `withinMm` (3D) of a longer pass
 * is that longer pass's own cut, so it is dropped. Longer passes are never dropped, so whatever covers a
 * dropped piece is still cut. Anything else is left exactly as it was.
 */
export function dropCoveredShortPasses(
  passes: readonly Float64Array[], maxLengthMm: number, withinMm: number,
): Float64Array[] {
  const lengthOf = (pass: Float64Array): number => {
    let length = 0;
    for (let i = 3; i < pass.length; i += 3) length += Math.hypot(pass[i] - pass[i - 3], pass[i + 1] - pass[i - 2]);
    return length;
  };
  const isShort = passes.map(pass => lengthOf(pass) <= maxLengthMm);
  const hosts = passes.filter((_, i) => !isShort[i]).map(pass => ({ pass, box: boxOf(pass, withinMm) }));
  if (hosts.length === 0) return passes.slice();
  return passes.filter((pass, i) => !isShort[i] || !coveredBy(pass, hosts, withinMm));
}

interface Box { minX: number; minY: number; maxX: number; maxY: number }

function boxOf(pass: Float64Array, margin: number): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (let i = 0; i < pass.length; i += 3) {
    box.minX = Math.min(box.minX, pass[i] - margin); box.maxX = Math.max(box.maxX, pass[i] + margin);
    box.minY = Math.min(box.minY, pass[i + 1] - margin); box.maxY = Math.max(box.maxY, pass[i + 1] + margin);
  }
  return box;
}

function coveredBy(piece: Float64Array, hosts: ReadonlyArray<{ pass: Float64Array; box: Box }>, withinMm: number): boolean {
  if (!piece.every(Number.isFinite)) return false;
  for (let i = 0; i < piece.length; i += 3) {
    const px = piece[i], py = piece[i + 1], pz = piece[i + 2];
    let near = false;
    for (const { pass: host, box } of hosts) {
      if (px < box.minX || px > box.maxX || py < box.minY || py > box.maxY) continue;
      for (let j = 3; j < host.length && !near; j += 3) {
        if (segmentDistance(px, py, pz, host, j - 3, j) <= withinMm) near = true;
      }
      if (near) break;
    }
    if (!near) return false;
  }
  return true;
}

/** 3D distance from a point to the host segment [a, b] (offsets into `host`); NaN heights never cover. */
function segmentDistance(px: number, py: number, pz: number, host: Float64Array, a: number, b: number): number {
  const ax = host[a], ay = host[a + 1], az = host[a + 2], bx = host[b], by = host[b + 1], bz = host[b + 2];
  if (!Number.isFinite(az) || !Number.isFinite(bz)) return Infinity;
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const length2 = ux * ux + uy * uy + uz * uz;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ux + (py - ay) * uy + (pz - az) * uz) / length2)) : 0;
  return Math.hypot(px - (ax + ux * t), py - (ay + uy * t), pz - (az + uz * t));
}
