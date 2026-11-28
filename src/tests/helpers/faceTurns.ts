// Item (c): shared measurements for the Face Smooth tests.
import type { ToolpathMove } from '../../types'

type Move = ToolpathMove
const isArc = (m: Move) => m.type === 'arc_cw' || m.type === 'arc_ccw'
/** Unit XY heading of move b (from a) at its start (end=false) or end (end=true). */
function heading(a: Move, b: Move, end: boolean): [number, number] | null {
  if (isArc(b)) {
    const p = end ? b : a, rx = p.x - b.cx!, ry = p.y - b.cy!, r = Math.hypot(rx, ry)
    if (r < 1e-9) return null
    return b.type === 'arc_ccw' ? [-ry / r, rx / r] : [ry / r, -rx / r]
  }
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy)
  return d < 1e-9 ? null : [dx / d, dy / d]
}

/** The turns of a Face: what runs between one cutting pass and the next at the same depth. */
export function faceTurns(moves: Move[]): { hops: number; turns: number; withoutArc: number; corners: string[] } {
  const cuts = moves.flatMap((m, i) => i > 0 && m.type === 'feed' && m.role === 'cut' && Math.abs(m.z - moves[i - 1].z) < 1e-9 ? [i] : [])
  let hops = 0, turns = 0, withoutArc = 0
  const corners: string[] = []
  for (let k = 1; k < cuts.length; k++) {
    const i = cuts[k - 1], j = cuts[k]
    if (Math.abs(moves[i].z - moves[j].z) > 1e-9) continue   // a new depth, not a turn
    const between = moves.slice(i + 1, j)
    // One pass may be several feed moves in a row (its feed follows the load): same heading, nothing between.
    const ahead = heading(moves[i - 1], moves[i], true), next = heading(moves[i], moves[j], false)
    if (between.length === 0 && ahead && next && ahead[0] * next[0] + ahead[1] * next[1] > 0.9999) continue
    turns++
    if (between.some(m => m.type === 'rapid' || Math.abs(m.z - moves[i].z) > 1e-9)) { hops++; continue }
    if (!between.some(isArc)) withoutArc++
    for (let n = i; n < j; n++) {
      const out = heading(moves[n - 1], moves[n], true), into = heading(moves[n], moves[n + 1], false)
      if (!out || !into) continue
      const turn = Math.acos(Math.max(-1, Math.min(1, out[0] * into[0] + out[1] * into[1]))) * 180 / Math.PI
      if (turn > 1) corners.push(`${turn.toFixed(0)} deg corner at (${moves[n].x.toFixed(2)}, ${moves[n].y.toFixed(2)})`)
    }
  }
  return { hops, turns, withoutArc, corners }
}

/** Cells of the faced boundary (inside the stock) that the cutter sweeps at each cutting depth. */
export function facedCells(moves: Move[], radius: number, loop: { x: number; y: number }[],
  block: { min: { x: number; y: number }; max: { x: number; y: number } }, cell = 0.25): Map<number, Set<number>> {
  const nx = Math.ceil((block.max.x - block.min.x) / cell), ny = Math.ceil((block.max.y - block.min.y) / cell)
  const inside = (x: number, y: number) => { let odd = false
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) { const a = loop[i], b = loop[j]
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) odd = !odd }
    return odd }
  const levels = new Map<number, Set<number>>()
  const stamp = (x: number, y: number, z: number) => {
    const key = Math.round(z * 1000)
    let cells = levels.get(key); if (!cells) levels.set(key, cells = new Set())
    const i0 = Math.max(0, Math.floor((x - radius - block.min.x) / cell)), i1 = Math.min(nx - 1, Math.floor((x + radius - block.min.x) / cell))
    const j0 = Math.max(0, Math.floor((y - radius - block.min.y) / cell)), j1 = Math.min(ny - 1, Math.floor((y + radius - block.min.y) / cell))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cx = block.min.x + (i + 0.5) * cell, cy = block.min.y + (j + 0.5) * cell
      if (Math.hypot(cx - x, cy - y) <= radius - cell && inside(cx, cy)) cells.add(j * nx + i)
    }
  }
  for (let n = 1; n < moves.length; n++) {
    const a = moves[n - 1], b = moves[n]
    if (b.type === 'rapid' || Math.abs(a.z - b.z) > 1e-9) continue
    if (isArc(b)) {
      const r = Math.hypot(a.x - b.cx!, a.y - b.cy!), a0 = Math.atan2(a.y - b.cy!, a.x - b.cx!)
      let sweep = Math.atan2(b.y - b.cy!, b.x - b.cx!) - a0
      if (b.type === 'arc_ccw' && sweep <= 0) sweep += 2 * Math.PI
      if (b.type === 'arc_cw' && sweep >= 0) sweep -= 2 * Math.PI
      const steps = Math.max(2, Math.ceil(Math.abs(sweep) * r / (cell / 2)))
      for (let k = 0; k <= steps; k++) stamp(b.cx! + r * Math.cos(a0 + sweep * k / steps), b.cy! + r * Math.sin(a0 + sweep * k / steps), b.z)
    } else {
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (cell / 2)))
      for (let k = 0; k <= steps; k++) stamp(a.x + (b.x - a.x) * k / steps, a.y + (b.y - a.y) * k / steps, b.z)
    }
  }
  return levels
}


export const FACE_STOCK = { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 40, z: 16 } }
const ALLOWANCE = 0.25

export interface FixtureBox { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }
/** A closed box mesh, as the worker receives modelled workholding. */
export function fixtureBox(b: FixtureBox) {
  const p = [[b.minX, b.minY, b.minZ], [b.maxX, b.minY, b.minZ], [b.maxX, b.maxY, b.minZ], [b.minX, b.maxY, b.minZ],
    [b.minX, b.minY, b.maxZ], [b.maxX, b.minY, b.maxZ], [b.maxX, b.maxY, b.maxZ], [b.minX, b.maxY, b.maxZ]].flat()
  const i = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
  return { positions: new Float32Array(p), indices: new Uint32Array(i) }
}

/** A real COMPUTE_FACE request: 80 x 40 x 16 stock faced 0.5 mm deep with a 6 mm cutter, 4.2 mm stepover. */
export function faceRequest(transition: 'straight' | 'smooth', workholding: ReturnType<typeof fixtureBox>[]) {
  return { type: 'COMPUTE_FACE', payload: {
    opId: 'face', setupId: 'setup', wcsOrigin: { x: 0, y: 0, z: 16 }, wcsLabel: 'G54', noEarlierOperations: true,
    heights: { clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 5,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -0.5, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 4.2, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 1, springPasses: 0, overlapMm: 0 },
    linking: { entryType: 'ramp_linear', rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0,
      retractType: 'full', transitionType: 'safe_height' },
    feedrateOverride: { enabled: false, rpm: 10000, feedRate: 800, plungeRate: 150, rampFeedrate: 225,
      leadInFeedrate: 800, leadOutFeedrate: 800, fastTraverseFeedrate: 5000, finishFeedrate: 800 },
    tool: { id: 't', name: '6 mm flat end mill', type: 'flat_end_mill', diameter: 6, shankDiameter: 6, overallLength: 50,
      fluteLength: 18, shoulderLength: 0, numberOfFlutes: 2, cornerRadius: 0, material: 'carbide', coating: 'none',
      toolNumber: 1, cutHand: 'right', feedsAndSpeeds: { default: { rpm: 10000, feedRate: 800, plungeRate: 150,
        depthOfCut: 0.5, stepover: 2.4, rampAngle: 2, coolant: 'air' } } },
    loops: [{ id: '__stock_footprint__', closed: true, type: 'contour', points: [
      { x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 40 }, { x: 0, y: 40 }] }],
    stockBlock: FACE_STOCK, clearanceAllowanceMm: ALLOWANCE, workholding, machineRapidRate: 5000,
    machineMotion: { axisAccelerations: { x: 1000, y: 1000, z: 1000 }, maxVelocityMmMin: { x: 5000, y: 5000, z: 3000 } },
    machineMaxVelocityMmMin: { x: 5000, y: 5000, z: 3000 },
    params: { boundarySource: 'stock', geometryId: '__stock__', loopIds: [], stockOffset: 0, boundaryContainment: 'outside',
      avoidanceLoopIds: [], pattern: 'zigzag', passAngle: 0, direction: 'both_ways', fromOtherSide: false, passExtension: 3,
      chipThinning: false, bothSidesPerLevel: true, floorStockToLeave: 0, finishPass: false, entryType: 'plunge',
      leadInRadius: 0, leadOutRadius: 0, keepToolDown: true, maxStayDownDistance: 50, extendBeforeRetract: true,
      transition, tolerance: 0.01, heightReference: 'stock_top', planeOffset: 0, clearanceAllowanceMm: ALLOWANCE },
  } }
}

