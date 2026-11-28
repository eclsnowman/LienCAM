import type { IrMove } from './ir'
import { standoffMm } from './standoffs'
import { linkRuntime, type StockField } from './runtime'

/**
 * P1-H2 (TOOLPATH-SPEC H2; Owner card Q4 11-11: "I can rapid down to the feed
 * height then transfer to a different speed"). A vertical start onto the blank
 * as loaded, whose real top is unknown, is ONE shape for every family:
 * rapid to Feed, feed at the operation's cutting feed down to the declared
 * stock top plus the material standoff, then the entry's plunge rate into
 * material (E2). Returns the moves after the tool is already at (x, y) above
 * Feed; the last move ends at entryZ.
 */
export function roughStockDescent(x: number, y: number, feedZ: number, entryZ: number, stockTopZ: number | undefined,
  standing?: { stock: StockField; diameter: number }): IrMove[] {
  const out: IrMove[] = [{ t: 'rapid', x, y, z: feedZ, role: 'rapid' }]
  // The declared top can sit below the blank as replayed (an op's own Top);
  // the fed air leg ends above whichever is higher under the whole cutter.
  if (standing) {
    const top = linkRuntime().intrusion(standing.stock, { x0: x, y0: y, z0: feedZ, x1: x, y1: y, z1: entryZ },
      { kind: 'flat', diameter: standing.diameter }).materialTopZ
    if (Number.isFinite(top)) stockTopZ = Math.max(stockTopZ ?? -Infinity, top)
  }
  const airZ = stockTopZ === undefined || !Number.isFinite(stockTopZ)
    ? feedZ : Math.min(feedZ, Math.max(entryZ, stockTopZ + standoffMm('material_top')))
  // The fed air leg is the H2 approach itself (lead-in rate = the operation's
  // cutting feed), not a link: it is never priced or proved as travel.
  if (airZ < feedZ) out.push({ t: 'feed', x, y, z: airZ, role: 'lead_in' })
  if (entryZ < airZ) out.push({ t: 'feed', x, y, z: entryZ, role: 'plunge' })
  return out
}
