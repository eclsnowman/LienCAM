import { pointInRing, type RegionComponent } from './cutRegion';
import type { ZDexelField } from '../stock';

/** Operation-local observations only: never used to select or alter motion. */
export class DroppedAdaptiveRegions {
  private readonly regions = new Map<string, { component: RegionComponent; z: number; reasons: Set<string> }>();

  add(component: RegionComponent, z: number, reason: string): void {
    const key = `${z}:${Array.from(component.boundary).join(',')}`;
    const prior = this.regions.get(key);
    if (prior) prior.reasons.add(reason);
    else this.regions.set(key, { component, z, reasons: new Set([reason]) });
  }

  report(stock: ZDexelField, say: (message: string) => void): void {
    for (const { component, z, reasons } of this.regions.values()) {
      const ring = component.boundary;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let k = 0; k < ring.length; k += 2) {
        minX = Math.min(minX, ring[k]); maxX = Math.max(maxX, ring[k]);
        minY = Math.min(minY, ring[k + 1]); maxY = Math.max(maxY, ring[k + 1]);
      }
      const i0 = Math.max(0, Math.floor((minX - stock.originX) / stock.cell));
      const i1 = Math.min(stock.nx - 1, Math.ceil((maxX - stock.originX) / stock.cell));
      const j0 = Math.max(0, Math.floor((minY - stock.originY) / stock.cell));
      const j1 = Math.min(stock.ny - 1, Math.ceil((maxY - stock.originY) / stock.cell));
      let depth = 0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = stock.centerX(i), y = stock.centerY(j);
        if (!pointInRing(ring, x, y) || component.holes.some(hole => pointInRing(hole, x, y))) continue;
        const column = stock.colIndex(i, j);
        depth = Math.max(depth, stock.top[column] - Math.max(z, stock.bottom[column]));
      }
      // A later visit may have recovered everything the earlier visit declined.
      if (depth <= 1e-6) continue;
      say(`3D Adaptive left stock in X ${minX.toFixed(2)} to ${maxX.toFixed(2)}, Y ${minY.toFixed(2)} to ${maxY.toFixed(2)} at Z ${z.toFixed(2)} mm: up to ${(Math.ceil(depth * 100) / 100).toFixed(2)} mm depth remains; ${[...reasons].join('; ')}.`);
    }
  }
}

export function adaptiveDropReason(reason: string): string {
  switch (reason) {
    case 'unsafe-re-entry': return 'the cutter could not safely get back into this area';
    case 'no-start-point': case 'no-entry': return 'no safe place to enter this area was found';
    case 'no-helix-fit': return 'there was no room for a safe helix or ramp';
    case 'wall-rim-overload': return 'cutting the remaining wall would overload the tool';
    case 'wall-coverage-direction': return 'the remaining wall could not be cut in the chosen direction';
    case 'over-cut': return 'cutting stopped after repeated passes over cleared ground';
    case 'max-passes': return 'the pass limit was reached with stock still standing';
    case 'no-progress': return 'cutting stopped making progress';
    case 'residual': return 'the remaining area could not be cleared';
    case 'wall-safety': return 'the wall cleanup could not clear the finished part';
    case 'terrace-unproductive': return 'the intermediate cleanup could not take a useful cut';
    default: return 'no cutting passes could be generated for the remaining area';
  }
}
