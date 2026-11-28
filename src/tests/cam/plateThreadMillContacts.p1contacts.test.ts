import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { checkAssemblyEnvelopeSweep, type SolidColumns } from '../../lib/cam/holderClearance'
import type { Tool, ToolpathMove } from '../../types'

// P1 re-measure 11-18 (PR #1313) found 19 assembly contacts on main, all in the plate
// bench's Thread Mill row: the thread was scored on the raw block, 9 mm deep in a
// 2.2 mm counterbore, with a tool whose neck was dropped. The bench now opens the
// counterbore with a Bore first, threads the wall's own depth, and the tool states
// its shoulder. These are that row's measured moves (bench, BENCH_ARCHIVE_MOVES=1).
const dir = 'src/tests/fixtures/P1-CONTACTS-1118'
const moves: ToolpathMove[] = JSON.parse(readFileSync(fixturePath(`${dir}/plate-thread-mill-moves.json`), 'utf8'))
const score = JSON.parse(readFileSync(fixturePath(`${dir}/plate-thread-mill-score.json`), 'utf8'))

// The bench tool (tools/bench/toolpath-timing.mjs, quality mode).
const benchTool: Tool = {
  id: 'bench-thread_mill', name: 'Benchmark 6 mm thread_mill', type: 'thread_mill', diameter: 6,
  fluteLength: 60, shankDiameter: 6, overallLength: 100, numberOfFlutes: 2, material: 'carbide',
  coating: 'none', notes: '', feedsAndSpeeds: {}, angleFromAxisDeg: 45,
  threadPitch: 1.5, threadFormAngleDeg: 60, threadTeethCount: 1, neckDiameter: 3.5, shoulderLength: 20,
}

// Plate-NEMA17 at the thread: plate Z 0..4, a 22.4 mm counterbore from 4 down to 1.8,
// an 8 mm hole through. The stock block is Z 0..9. The opener bored the counterbore's
// loop (major - pitch) from the stock top to 1.8, leaving at most 0.1 mm on the wall.
const counterboreR = 11.2, throughR = 4
const openedR = (score.recipe.majorDiameter - 1.5) / 2 - 0.1
const cell = 0.05, half = 16, n = Math.round(2 * half / cell)
function columns(span: (r: number) => number[]): SolidColumns {
  const spanStart = new Uint32Array(n * n + 1), z: number[] = []
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    spanStart[j * n + i] = z.length
    z.push(...span(Math.hypot(-half + (i + .5) * cell, -half + (j + .5) * cell)))
  }
  spanStart[n * n] = z.length
  return { originX: -half, originY: -half, cell, nx: n, ny: n, spanStart, spanZ: Float64Array.from(z) }
}
const part = columns(r => r > counterboreR ? [0, 4] : r > throughR ? [0, 1.8] : [])
const stock = columns(r => r > openedR ? [0, 9] : r > throughR ? [0, 1.8] : [])

function segments(a: ToolpathMove, b: ToolpathMove): [ToolpathMove, ToolpathMove][] {
  if (b.type !== 'arc_cw' && b.type !== 'arc_ccw') return [[a, b]]
  const cx = b.cx!, cy = b.cy!, r = Math.hypot(a.x - cx, a.y - cy), a0 = Math.atan2(a.y - cy, a.x - cx)
  let d = Math.atan2(b.y - cy, b.x - cx) - a0
  if (b.type === 'arc_ccw') while (d <= 1e-9) d += 2 * Math.PI
  else while (d >= -1e-9) d -= 2 * Math.PI
  const k = Math.ceil(Math.abs(d) / (Math.PI / 90)), out: [ToolpathMove, ToolpathMove][] = []
  let p = a
  for (let i = 1; i <= k; i++) {
    const t = i / k, q = { ...b, x: cx + r * Math.cos(a0 + d * t), y: cy + r * Math.sin(a0 + d * t), z: a.z + (b.z - a.z) * t }
    out.push([p, q]); p = q
  }
  return out
}
function assemblyHits(tool: Tool): number[] {
  const hits: number[] = []
  for (let i = 1; i < moves.length; i++) {
    const hit = segments(moves[i - 1], moves[i]).some(([a, b]) => checkAssemblyEnvelopeSweep({
      from: a, to: b, tool, stock, part, workholding: [], cutsStock: moves[i].type !== 'rapid',
      allowanceMm: 0, partAllowanceMm: 0,
    }).collisions.some(c => c.component !== 'cutter'))
    if (hit) hits.push(i)
  }
  return hits
}

describe('plate bench Thread Mill row (P1 contacts)', () => {
  it('was measured on the opened counterbore, to its floor, with 0 assembly contacts', () => {
    expect(score.opener.type).toBe('bore')
    expect(score.opener.generated.status).toBe('ready')
    expect(score.recipe.threadDepth).toBeCloseTo(2.2, 3)
    expect(Math.min(...moves.filter(m => m.type !== 'rapid').map(m => m.z))).toBeCloseTo(1.8, 6)
    expect(score.metrics.assemblyCollisionMoves).toBe(0)
    expect(score.metrics.partContactMoves).toBe(0)
  })

  it('its measured moves keep the neck and shank clear of the part and the opened stock', () => {
    expect(assemblyHits(benchTool)).toEqual([])
  })

  it('the same moves with a full shank right above the tooth still read as contacts', () => {
    // Proves the check sees this geometry: no neck = the shank rides the thread wall.
    expect(assemblyHits({ ...benchTool, neckDiameter: undefined, shoulderLength: undefined }).length).toBeGreaterThan(0)
  })
})
