// WO-266 geometry fixtures under the shared non-cutting contract.
// Owner approved replacing cutting links on 2026-11-07 (PR #612).
// These fixtures provide no remaining-stock field: neither stepover, cutter
// radius nor a sampled finished surface grants low-travel clearance.
// The wrapper preserves BOTH endpoints of every original cutting-pass segment.

import { describe, expect, it } from 'vitest';
import {
  buildLinkedPath as buildContractPath,
  type ConnectorSampler,
  type LinkPolicy,
  type PathBuildHeights,
} from '../../cam3d/pathbuild';
import type { IrMove } from '../../cam3d/ir/types';

async function buildLinkedPath(...args: Parameters<typeof buildContractPath>): Promise<IrMove[]> {
  const moves = await buildContractPath(...args);
  const segments = moves.flatMap((m, i) => m.role === 'cut' && i > 0
    ? [[moves[i - 1].x, moves[i - 1].y, moves[i - 1].z, m.x, m.y, m.z]] : []);
  const expected = args[0].flatMap((source, i) => {
    const points = Array.from({length: source.length / 3}, (_, j) => Array.from(source.slice(j * 3, j * 3 + 3)));
    if ((args[2].zigzag ?? true) && i % 2) points.reverse();
    return points.slice(1).map((point, j) => [...points[j], ...point]);
  });
  expect(segments).toEqual(expected);
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i];
    if (b.t === 'rapid' && (a.x !== b.x || a.y !== b.y)) {
      const floor = args[1].materialTopZ === undefined ? args[1].clearanceZ : args[1].materialTopZ + 1;
      expect(Math.min(a.z, b.z)).toBeGreaterThanOrEqual(floor);
    }
  }
  return moves;
}

/** Build an xyz-triple pass from point tuples. */
function pass(points: Array<[number, number, number]>): Float64Array {
  const out = new Float64Array(points.length * 3);
  for (let i = 0; i < points.length; i++) {
    out[i * 3] = points[i][0];
    out[i * 3 + 1] = points[i][1];
    out[i * 3 + 2] = points[i][2];
  }
  return out;
}

/** Straight pass along +X at y, z=0, integer-mm points 0..len. */
function xPass(y: number, len: number): Float64Array {
  const pts: Array<[number, number, number]> = [];
  for (let x = 0; x <= len; x++) pts.push([x, y, 0]);
  return pass(pts);
}

const flatSampler: ConnectorSampler = (xy) => Promise.resolve(new Float64Array(xy.length / 2));

function constSampler(z: number): ConnectorSampler {
  return (xy) => Promise.resolve(new Float64Array(xy.length / 2).fill(z));
}

const HEIGHTS: PathBuildHeights = { clearanceZ: 10, retractZ: 1, feedZ: 1 };

/** The WO-260 reproduction's own numbers: 3 mm cutter radius, 2 mm stepover. */
const REPRO_POLICY: LinkPolicy = { stepover: 2, cutterContactRadiusMm: 3 };

const links = (ms: IrMove[]): IrMove[] => ms.filter((m) => m.role === 'stepover');


describe('WO-266 a link is judged on where the whole cutter goes', () => {
  it('requires stock proof for a 2.5 mm connector even ALONG the swept corridor', async () => {
    const along = [xPass(0, 10), pass([[5, 0, 0], [7.5, 0, 0]])];
    const moves = await buildLinkedPath(along, HEIGHTS, REPRO_POLICY, flatSampler);

    expect(links(moves).length).toBe(0);

    expect(moves.filter((m) => m.t === 'rapid')).toHaveLength(4);
  });

  it('REFUSES a 2.5 mm connector of the same length running PERPENDICULAR', async () => {
    const across = [xPass(0, 10), xPass(2.5, 10)];
    const moves = await buildLinkedPath(across, HEIGHTS, REPRO_POLICY, flatSampler);

    expect(links(moves)).toHaveLength(0);
  });

  it('is the WO-260 reproduction, refused on its own numbers', async () => {
    const repro = [
      pass([[0, 0, 0], [10, 0, 0]]),
      pass([[0, 2.5, 0], [10, 2.5, 0]]),
    ];
    const moves = await buildLinkedPath(
      repro,
      { clearanceZ: 10, retractZ: 5, feedZ: 5 },
      REPRO_POLICY,
      flatSampler,
    );
    expect(links(moves)).toHaveLength(0);
  });

  it('requires stock proof at the old 2 * stepover outer gate', async () => {
    const maxAlong = [xPass(0, 10), pass([[3, 0, 0], [6, 0, 0]])]; // -> (10,0)->(6,0), 4 mm
    expect(4).toBe(2 * REPRO_POLICY.stepover);
    const moves = await buildLinkedPath(maxAlong, HEIGHTS, REPRO_POLICY, flatSampler);
    expect(links(moves).length).toBe(0);
  });

  it('neither long along-corridor nor short across-corridor links borrow stock proof', async () => {
    const longAlong = [xPass(0, 10), pass([[4, 0, 0], [6.5, 0, 0]])]; // -> (10,0)->(6.5,0)
    const shortAcross = [xPass(0, 10), xPass(2.5, 10)];

    expect(
      links(await buildLinkedPath(longAlong, HEIGHTS, REPRO_POLICY, flatSampler)).length,
    ).toBe(0);
    expect(
      links(await buildLinkedPath(shortAcross, HEIGHTS, REPRO_POLICY, flatSampler)),
    ).toHaveLength(0);
  });
});


describe('WO-266 an escaping link may not cut deeper than the operation itself', () => {
  it('does not treat one stepover of cutting as non-cutting clearance', async () => {
    const raster = [xPass(0, 10), xPass(2, 10)];
    const moves = await buildLinkedPath(raster, HEIGHTS, REPRO_POLICY, flatSampler);
    expect(links(moves).length).toBe(0);

  });

  it('stepover does not grant clearance at or near the old gate', async () => {
    const across = [xPass(0, 10), xPass(2.5, 10)]; // 2.5 mm escape
    const wideEnough: LinkPolicy = { ...REPRO_POLICY, stepover: 2.5 };
    const justUnder: LinkPolicy = { ...REPRO_POLICY, stepover: 2.4999 };
    expect(
      links(await buildLinkedPath(across, HEIGHTS, wideEnough, flatSampler)).length,
    ).toBe(0);
    expect(
      links(await buildLinkedPath(across, HEIGHTS, justUnder, flatSampler)),
    ).toHaveLength(0);
  });

  it('neither a wider cutter nor a coarse stepover grants stock clearance', async () => {
    const coarse = [xPass(0, 10), xPass(4, 10)];
    const smallCutter: LinkPolicy = { stepover: 4, cutterContactRadiusMm: 3 };
    expect(links(await buildLinkedPath(coarse, HEIGHTS, smallCutter, flatSampler))).toHaveLength(0);

    const wideCutter: LinkPolicy = { stepover: 4, cutterContactRadiusMm: 6 };
    expect(
      links(await buildLinkedPath(coarse, HEIGHTS, wideCutter, flatSampler)).length,
    ).toBe(0);
  });

  it('requires stock proof even along a swept elbow', async () => {
    const elbow = pass([[0, 0, 0], [5, 0, 0], [10, 0, 0], [10, 2, 0], [10, 4, 0]]);
    const next = pass([[10, -2, 0], [10, 0.5, 0]]); // reversed -> starts (10,0.5)
    const moves = await buildLinkedPath([elbow, next], HEIGHTS, REPRO_POLICY, flatSampler);
    expect(links(moves).length).toBe(0);
    const ex = 10;
    const ey = 4;
    expect(Math.hypot(10 - ex, 0.5 - ey)).toBeGreaterThan(REPRO_POLICY.cutterContactRadiusMm);
  });
});


describe('WO-266 refusing a link changes nothing else', () => {
  it('uses the proved material-top safe plane without the retired P2 cutting link', async () => {
    const MAT = 5;
    const flat = (y: number): Float64Array =>
      pass([[0, y, MAT], [5, y, MAT], [10, y, MAT]]);
    const slab = [flat(0), flat(2.5)];
    const heights: PathBuildHeights = { clearanceZ: 10, retractZ: 6, feedZ: 6, materialTopZ: MAT };
    const narrow: LinkPolicy = { stepover: 2, cutterContactRadiusMm: 1 };

    const moves = await buildLinkedPath(slab, heights, narrow, constSampler(MAT));
    expect(links(moves).length).toBe(0);

  });

  it('retracts over the traverse plane when neither proof holds', async () => {
    const across = [xPass(0, 10), xPass(2.5, 10)];
    const moves = await buildLinkedPath(across, HEIGHTS, REPRO_POLICY, flatSampler);

    expect(links(moves)).toHaveLength(0);
    const rapids = moves.filter((m) => m.t === 'rapid');
    expect(rapids).toHaveLength(4);
    for (const m of rapids) expect(m.z).toBe(HEIGHTS.clearanceZ);
    // Owner 2026-11-13: unknown stock requires a ramp, never an unchosen plunge.
    expect(moves.some((m) => m.role === 'plunge')).toBe(false);
    expect(moves.some((m) => m.role === 'lead_in')).toBe(true);

  });

  it('costs no surface queries: an unprovable link is refused before sampling', async () => {
    const across = [xPass(0, 10), xPass(2.5, 10)];
    let calls = 0;
    const counting: ConnectorSampler = (xy) => {
      calls++;
      return flatSampler(xy);
    };
    await buildLinkedPath(across, HEIGHTS, REPRO_POLICY, counting);
    expect(calls).toBe(0);
  });

  it('a shared endpoint continues the cut after the required ramp', async () => {
    const a = xPass(0, 4);
    const b = pass([[4, 4, 0], [4, 0, 0]]); // reversed by zigzag -> starts (4,0,0)
    const tiny: LinkPolicy = { stepover: 2, cutterContactRadiusMm: 0.001 };
    const moves = await buildLinkedPath([a, b], HEIGHTS, tiny, flatSampler);
    // The wrapper above proves every original cut segment is preserved.
    // Owner 2026-11-13: the first entry ramps; the shared endpoint needs no new entry.
    expect(moves.some(m => m.role === 'plunge')).toBe(false);
    expect(moves.filter(m => m.t === 'rapid')).toHaveLength(2);
    expect(moves.filter(m => m.role === 'cut').at(-1)).toMatchObject({x:4,y:4,z:0});
  });

  it('stays deterministic: two builds of the refused case are identical', async () => {
    const across = [xPass(0, 10), xPass(2.5, 10)];
    const a = await buildLinkedPath(across, HEIGHTS, REPRO_POLICY, flatSampler);
    const b = await buildLinkedPath(across, HEIGHTS, REPRO_POLICY, flatSampler);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
