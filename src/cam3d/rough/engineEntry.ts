import { adaptive3dSetting, ADAPTIVE_3D_ACTIVE } from '../../kernel/ops/adaptive/mode';
// cam3d rough: the SINGLE read-only bridge to the 2D adaptive-clearing engine.
//
// The 3D rougher reuses the proven 2D adaptive engine
// (src/lib/cam/adaptiveClearing2d) to clear one per-level compartment at a time.
// That engine is imported READ-ONLY -- it is never modified. Concentrating the
// cross-package imports here (rather than sprinkling deep relative paths through
// feature.ts / emit.ts / the strategy) keeps the dependency on the 2D engine
// visible in ONE place and easy to audit against the "do not touch the 2D
// engine" constraint.
//
// Only the engine's documented entry points are re-exported: the async wasm
// init (SEPARATE from geom2d's), the synchronous per-feature clearer, and the
// value/type shapes strategies pass across the boundary.

import {
  processFeature as engineProcessFeature,
  type ProcessParams as EngineProcessParams,
  type Feature,
  type FeatureResult,
} from '../../lib/cam/adaptiveClearing2d/engine/processFeature';

export type ProcessParams = EngineProcessParams & {
  /** WO-2406: observation transport only; stripped before calling the engine. */
  plannerProgressChannel?: string;
};

// Pack v4 M4: the 3D rougher's load measure. The bitmap method is the default (graded stack,
// kernel/ops/adaptive/mode.ts, since 11-19); the polygon measure stays as the fallback
// (build with VITE_ADAPTIVE_3D=old).
const BITMAP_LOAD = adaptive3dSetting('LOAD_METHOD') === 'bitmap';
// Pack v4 experiment, opt-in (VITE_ADAPTIVE_3D_TRANSIT=final): the planner emits a transit between passes as a
// plain lift; the rougher's final shared linker, which re-plans every non-cutting span anyway, decides stay-down.
// 'budget' (Architect 11-18 rule b): the final linker takes only the transits whose planner search works over a large
// cleared region (more than TRANSIT_BUDGET_VERTICES vertices); smaller parts keep the planner's own routed stay-downs.
// Picked from the measured distribution (fable-tray/tcost): tray 40% heavy requests median 3,143 / 6,151 vertices per
// transit; Freeform dome max 1,327; knob max 2,408.
const TRANSIT_BUDGET = adaptive3dSetting('TRANSIT') === 'budget';
const TRANSIT_BUDGET_VERTICES = Number(adaptive3dSetting('TRANSIT_VERTS') ?? 2500) || 2500;
const TRANSIT_BY_FINAL_LINKER = adaptive3dSetting('TRANSIT') === 'final' || TRANSIT_BUDGET;
// Pack v4 (C), with TRANSIT=final: only transits longer than this many tool diameters go to the final linker.
const TRANSIT_MIN_DIAMETERS = Number(adaptive3dSetting('TRANSIT_MIN') ?? 0) || 0;
// Pack v4 KNOB PASS ORDER, opt-in (VITE_ADAPTIVE_3D_NEXT_START=reach): a next start across standing stock from the
// pass end is replaced by the walk's start nearest the pass end when that one is reached through cleared space.
const NEXT_START_REACH = adaptive3dSetting('NEXT_START') === 'reach';

export function processFeature(
  feature: Feature,
  requested: ProcessParams,
  onPassProgress?: (fraction: number) => void,
): FeatureResult {
  const params: ProcessParams = {
    ...requested,
    adaptive3d: ADAPTIVE_3D_ACTIVE,
    ...(BITMAP_LOAD && requested.loadMethod === undefined ? { loadMethod: 'bitmap' as const } : {}),
    ...(TRANSIT_BY_FINAL_LINKER && requested.transitByFinalLinker === undefined ? { transitByFinalLinker: true } : {}),
    ...(TRANSIT_MIN_DIAMETERS > 0 && requested.transitMinDiameters === undefined ? { transitMinDiameters: TRANSIT_MIN_DIAMETERS } : {}),
    ...(TRANSIT_BUDGET && requested.transitMinClearedVertices === undefined ? { transitMinClearedVertices: TRANSIT_BUDGET_VERTICES } : {}),
    ...(NEXT_START_REACH && requested.nextStartReach === undefined ? { nextStartReach: true } : {}),
  };
  if (params.plannerProgressChannel === undefined) {
    return engineProcessFeature(feature, params, onPassProgress);
  }
  const { plannerProgressChannel, ...engineParams } = params;
  const channel = new BroadcastChannel(plannerProgressChannel);
  let lastSentAt = -Infinity;
  try {
    return engineProcessFeature(feature, engineParams, fraction => {
      onPassProgress?.(fraction);
      const now = performance.now();
      // Equal coverage still means another real pass ran. Never send a timer
      // heartbeat: a stuck engine must remain visible to the stall watchdog.
      if (now - lastSentAt >= 1_000) {
        lastSentAt = now;
        channel.postMessage(fraction);
      }
    });
  } finally {
    channel.close();
  }
}

export {
  type Feature,
  type FeatureResult,
  type AdaptivePass,
  type AdaptiveEntry,
} from '../../lib/cam/adaptiveClearing2d/engine/processFeature';
export {
  ensureEngineClipperReady,
  type Pt as EnginePt,
  type Loop as EngineLoop,
} from '../../lib/cam/adaptiveClearing2d/engine/clipperEngine';
