// Qualify unreachable entry visits without changing the read-only 2D planner.
// A tiny planned entry alone is not proof: the WHOLE tool-centre region must
// disappear at the exact shared descent radius. The emitter then asks its live
// stock whether a shaft already exists before declining that visit.
import { offset } from '../geom2d';
import { loopToRing } from './convert';
import type { AdaptivePass, FeatureResult } from './engineEntry';
import { MIN_DESCENT_HELIX_RADIUS } from '../../lib/cam/adaptiveClearing2d/engine/processFeature';

export function entriesWithoutHelixRoom(result: Pick<FeatureResult, 'passes' | 'cutRegion'>): AdaptivePass[] {
  const candidates = result.passes.filter(pass => pass.type === 'entry'
    && pass.mode !== 'side' && pass.radius < MIN_DESCENT_HELIX_RADIUS);
  if (candidates.length === 0 || result.cutRegion.length === 0) return [];
  const region = result.cutRegion.map(loopToRing);
  return offset(region, -MIN_DESCENT_HELIX_RADIUS).length === 0 ? candidates : [];
}
