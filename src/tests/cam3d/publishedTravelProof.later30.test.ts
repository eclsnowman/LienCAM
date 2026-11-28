// LATER-30: the published-path travel proof under the default TAIL=one-proof.
//
// The default stack (kernel/ops/adaptive/mode.ts, TAIL 'one-proof') skips the WO-407 traverse re-proof of the
// fitted path in adaptiveRough and leaves the published path to the third proof: the full-envelope link proof
// that replans and proves every link and descent on the final geometry (one depth level at a time,
// levelLinkProof.ts). This file proves that reading instead of trusting it.
//
// The shape is WO-200's (proofChannel.wo200): the arc fit moves a pass off the planner's polyline, so a travel
// that was proved over the polyline's cut sits over stock the fitted path leaves standing. On the default fit
// the WO-200 pocket does not produce one, so the fit is loosened here (ADAPTIVE_FIT_POLICY, 4x the default
// half-tolerance) until it does: the path handed to the third proof then has rapids through standing stock,
// the worst a descent into 3.95 mm, the number WO-407 recorded. Everything else is the default stack.
//
// Differential: the same job twice. With the third proof, no rapid on the published path touches stock (it
// rerouted, fed down or lifted them). With the third proof switched off (each level's job returns the moves it
// was handed), the path that ships is the one with the rapids through stock, so the first test's safety check
// fails; the second test pins that, so the fixture cannot quietly lose its shape. To watch the first test fail:
// LATER30_THIRD_PROOF=off npx vitest run src/tests/cam3d/publishedTravelProof.later30.test.ts -t "with the third"

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { engagementPocket } from '../../cam3d/fixtures';
import type { IrMove } from '../../cam3d/ir/types';
import { irToToolpathMoves } from '../../cam3d/ir/toToolpathMoves';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import type { CutterSpec } from '../../cam3d/kernel/types';
import type { TraverseSafetyReport } from '../../cam3d/rough/traverseSafety';
import { ADAPTIVE_FIT_POLICY } from '../../cam3d/rough/smoothPath';
import { ZDexelField, maxTraverseIntrusion, removeSweep, type LinearMove } from '../../cam3d/stock';
import { adaptiveRough } from '../../cam3d/strategies/adaptiveRough';
import { adaptive3dSetting } from '../../kernel/ops/adaptive/mode';
import { effectiveMoveRole, isStockCuttingRole } from '../../lib/cam/stockCuttingRoles';
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling';

const probe = vi.hoisted(() => ({
  /** Switch the third proof off: each level's job returns the moves it was handed. */
  thirdProofOff: false,
  reports: [] as unknown[],
  /** The whole path handed to the third proof (adaptiveRough's own evidence hook). */
  handedIn: undefined as unknown[] | undefined,
}));

vi.mock('../../cam3d/rough/levelLinkProof', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/rough/levelLinkProof')>();
  const { typedMock } = await import('../support/typedMock');
  const runLinkProofJob: typeof actual.runLinkProofJob = (job, progress) => {
    if (probe.thirdProofOff) {
      return {
        moves: [...job.moves],
        report: { checked: 0, rerouted: 0, reroutedHitMaterial: 0, reroutedUnprovable: 0, liftedForHeadroom: 0,
          raisedOverWorkholding: 0, minLowTravelGapMm: Number.POSITIVE_INFINITY, descentsChecked: 0, descentsFedDown: 0,
          worstIntrusionMm: Number.NEGATIVE_INFINITY },
      };
    }
    const result = actual.runLinkProofJob(job, progress);
    probe.reports.push({ ...result.report });
    return result;
  };
  return typedMock<typeof import('../../cam3d/rough/levelLinkProof')>({ ...actual, runLinkProofJob });
});

// The WO-200 job (proofChannel.wo200.test.ts): the engagement pocket, a 3 mm flat, 4 mm steps.
const CUTTER: CutterSpec = { kind: 'flat', diameter: 3 };
const STOCK_BOUNDS = { minX: 0, minY: 0, minZ: 0, maxX: 90, maxY: 60, maxZ: 16 };
/** 4x the default fit (FIT 'half' = 0.5): loose enough that the fitted path leaves stock under its travels. */
const LOOSE_FIT_FRACTION = 2;
/** The operator's accepted brief engagement for a travel (proofChannel.wo200). */
const TRAVEL_CEILING_MM = 0.01;

interface TravelVerdict { worstMm: number; touching: number }

/**
 * An independent judge: replay the path's cuts into a fine stock (0.1 mm columns, arcs walked in 0.1 mm chords)
 * and measure every rapid, lateral or vertical, against the stock the cuts before it left.
 */
function judgeRapids(moves: readonly IrMove[]): TravelVerdict {
  const linear = sampleArcMovesForLinearConsumers(irToToolpathMoves({ moves } as Parameters<typeof irToToolpathMoves>[0]),
    { maxChordMm: 0.1, maxAngleDeg: 1 });
  const field = ZDexelField.fromBox(STOCK_BOUNDS, 0.1);
  let previous: { x: number; y: number; z: number } | undefined;
  let worstMm = Number.NEGATIVE_INFINITY;
  let touching = 0;
  for (const move of linear) {
    if (previous !== undefined) {
      const sweep: LinearMove = { x0: previous.x, y0: previous.y, z0: previous.z, x1: move.x, y1: move.y, z1: move.z };
      if (move.type === 'rapid' || move.role === 'rapid') {
        const hit = maxTraverseIntrusion(field, sweep, CUTTER).intrusionMm;
        worstMm = Math.max(worstMm, hit);
        if (hit > TRAVEL_CEILING_MM) touching++;
      } else if (isStockCuttingRole(effectiveMoveRole({ type: move.type, role: move.role }))) {
        removeSweep(field, sweep, CUTTER);
      }
    }
    previous = { x: move.x, y: move.y, z: move.z };
  }
  return { worstMm, touching };
}

async function roughThePocket(): Promise<IrMove[]> {
  probe.reports.length = 0;
  probe.handedIn = undefined;
  const kernel = new BvhKernel();
  const mesh = kernel.uploadMesh(engagementPocket());
  try {
    const ir = await adaptiveRough(kernel, {
      mesh,
      cutter: CUTTER,
      stockBounds: STOCK_BOUNDS,
      stockBoundsAreRealStock: true,
      cellSize: 1,
      maxStepdown: 4,
      stepover: 0.4,
      tolerance: 0.2,
      helixDiameter: 1.5,
      sideEntry: true,
      reachStockEdgeBy: 3,
      millingDirection: 'climb',
      materialTopZ: 16,
      heights: { clearanceZ: 20, retractZ: 16.5, feedZ: 16.5 },
    });
    return ir.moves;
  } finally {
    kernel.releaseMesh(mesh);
  }
}

describe('LATER-30 published-path travel proof under TAIL=one-proof', () => {
  const defaultFit = ADAPTIVE_FIT_POLICY.toleranceFraction;
  const hook = globalThis as { __adaptiveThirdProofCapture?: (capture: { moves: unknown[] }) => void };

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    ADAPTIVE_FIT_POLICY.toleranceFraction = LOOSE_FIT_FRACTION;
    hook.__adaptiveThirdProofCapture = (capture) => { probe.handedIn = [...capture.moves]; };
  });
  afterEach(() => {
    ADAPTIVE_FIT_POLICY.toleranceFraction = defaultFit;
    delete hook.__adaptiveThirdProofCapture;
    probe.thirdProofOff = false;
    vi.restoreAllMocks();
  });

  it('runs on the graded default stack', () => {
    // The point of the row: the WO-407 re-proof is skipped, the link proof runs per level, the fit is half.
    expect(adaptive3dSetting('TAIL')).toBe('one-proof');
    expect(adaptive3dSetting('LINK_PROOF')).toBe('levels');
    expect(defaultFit).toBe(0.5);
  });

  it('with the third proof, no rapid on the published path crosses the stock the fitted path leaves standing',
    { timeout: 300_000 }, async () => {
      probe.thirdProofOff = process.env.LATER30_THIRD_PROOF === 'off';
      const published = await roughThePocket();

      // The fitted path really does put travels over standing stock (the WO-200 shape), and it reaches the
      // third proof: that is the path that would ship without it.
      const handedIn = probe.handedIn as IrMove[] | undefined;
      expect(handedIn).toBeDefined();
      const before = judgeRapids(handedIn!);
      expect(before.touching).toBeGreaterThan(0);
      expect(before.worstMm).toBeGreaterThan(1);

      // No rapid on what ships meets the stock the published cuts leave...
      const after = judgeRapids(published);
      expect(after.touching).toBe(0);
      expect(after.worstMm).toBeLessThanOrEqual(TRAVEL_CEILING_MM);
      // ...because the third proof corrected travels (rerouted, fed down or lifted).
      const reports = probe.reports as TraverseSafetyReport[];
      const corrected = reports.reduce((n, r) => n + r.rerouted + r.descentsFedDown + r.liftedForHeadroom, 0);
      expect(corrected).toBeGreaterThan(0);
    });

  it('without the third proof, the rapids through standing stock ship (the fixture keeps its shape)',
    { timeout: 300_000 }, async () => {
      probe.thirdProofOff = true;
      const published = await roughThePocket();
      expect(probe.reports).toHaveLength(0);
      expect(published).toEqual(probe.handedIn);
      const shipped = judgeRapids(published);
      expect(shipped.touching).toBeGreaterThan(0);
      expect(shipped.worstMm).toBeGreaterThan(1);
    });
});
