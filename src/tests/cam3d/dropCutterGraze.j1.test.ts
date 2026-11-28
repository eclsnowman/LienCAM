// J1 (TOOLPATH-CORE plan, 11-19): on the tray, Parallel rows that run exactly
// one ball radius from a wall's top edge flipped every sample between the wall
// top (the tip a radius below the edge: the ball grazing it at its equator)
// and the surface below, on rounding noise: 1,758 tiny steep moves in 61 rows.
// An equator graze is no contact, so the row reads the surface below, the same
// at every sample, in the TypeScript kernel and the native one alike.

import { afterEach, describe, expect, it } from 'vitest';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { MeshBuilder } from '../../cam3d/fixtures/meshBuilder';
import { BALL_GRAZE_R2, dropTriangleBallCore } from '../../cam3d/kernel/dropCutter';
import { ensureDropContactWasmReady, setDropContactWasmEnabled } from '../../cam3d/kernel/dropContactWasm';

const R = 3;
const TOP = 19;
const FLOOR = 15;
// A wall block standing on a floor plate. The wall's long top edge runs along
// X at Y = WALL_Y with coordinates no binary fraction holds exactly, as on a
// real part; the row runs at Y = WALL_Y - R, one radius off that edge.
const X0 = 0.1, X1 = 9.7, WALL_Y = 0.3, WALL_Y1 = 5.3;
function part() {
  const b = new MeshBuilder();
  const v = (x: number, y: number, z: number) => b.vertex(x, y, z);
  // Floor plate top (a big quad at FLOOR, wider than the wall).
  b.quad(v(-10, -10, FLOOR), v(20, -10, FLOOR), v(20, 20, FLOOR), v(-10, 20, FLOOR));
  const t00 = v(X0, WALL_Y, TOP), t10 = v(X1, WALL_Y, TOP), t11 = v(X1, WALL_Y1, TOP), t01 = v(X0, WALL_Y1, TOP);
  const c00 = v(X0, WALL_Y, FLOOR), c10 = v(X1, WALL_Y, FLOOR), c11 = v(X1, WALL_Y1, FLOOR), c01 = v(X0, WALL_Y1, FLOOR);
  b.quad(t00, t10, t11, t01);
  b.quad(c00, c10, t10, t00);
  b.quad(c10, c11, t11, t10);
  b.quad(c11, c01, t01, t11);
  b.quad(c01, c00, t00, t01);
  return b.build();
}

describe('J1: a ball one radius off a wall top edge reads the surface below at every sample', () => {
  const xs: number[] = [];
  for (let i = 0; i <= 800; i++) xs.push(2 + i * 0.0071);
  // The mesh stores float32 vertices; the row sits exactly one radius off the
  // stored edge, as row y=-17.5 sits off the tray wall's top edge at y=-14.5.
  const rowY = Math.fround(WALL_Y) - R;
  const xy = new Float64Array(xs.flatMap(x => [x, rowY]));

  afterEach(() => setDropContactWasmEnabled(true));

  async function rowHeights(wasm: boolean): Promise<Set<string>> {
    setDropContactWasmEnabled(wasm);
    const k = new BvhKernel();
    const mesh = k.uploadMesh(part());
    const c = k.makeCutter({ kind: 'ball', diameter: 2 * R });
    try {
      const z = await k.dropPoints(mesh, c, xy, -50);
      return new Set(Array.from(z, v => v.toFixed(9)));
    } finally {
      k.releaseCutter(c);
    }
  }

  it('the TypeScript kernel: no sample grazes the edge into the wall-top height', async () => {
    expect([...await rowHeights(false)]).toEqual([FLOOR.toFixed(9)]);
  });

  it('the native kernel answers the same', async () => {
    expect(await ensureDropContactWasmReady()).toBe(true);
    expect([...await rowHeights(true)]).toEqual([FLOOR.toFixed(9)]);
  });

  it('a true contact just inside the radius still counts, and an equator graze does not', () => {
    // Horizontal edge at height TOP along X, the ball axis d off it in Y.
    const tri = (d: number) => dropTriangleBallCore(R, 5, -d, 0, 0, TOP, 10, 0, TOP, 5, 4, TOP);
    expect(tri(R * (1 - 1e-6))).toBeGreaterThan(TOP - R);
    expect(tri(R)).toBe(-Infinity);
    expect(tri(R * Math.sqrt(1 - BALL_GRAZE_R2 / 2))).toBe(-Infinity);
  });
});
