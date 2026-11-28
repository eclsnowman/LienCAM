import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ChamferWorkerPayload } from '../../lib/cam/types'
import type { ToolpathMove } from '../../types'
import { ZDexelField, removeSweep } from '../../cam3d/stock'
import { isStockCuttingRole, effectiveMoveRole } from '../../lib/cam/stockCuttingRoles'
import { prepareProfileClearSpace } from '../../lib/cam/holderClearanceGate'
import { checkProfileWorkholdingSweep } from '../../lib/cam/holderClearance'
import { toolpathMovesToLinearSweeps } from '../../cam3d/rough/replayStock'

const dir = 'src/tests/fixtures/entry-exit-shared'
interface Receipt {
  op: { name: string; status: string; params: Record<string, unknown>; estimatedCutTimeMs: number; toolpathMoves: ToolpathMove[] }
  request: { payload: ChamferWorkerPayload }
  notices: string[]
  scene?: { id: string; name: string; stockId?: string; workholding?: boolean }[]
}
const receipt = (name: string): Receipt => JSON.parse(readFileSync(fixturePath(`${dir}/round2-${name}.json`), 'utf8'))

/** Independent production dexel replay. A cone is replayed as inscribed flat
 * cylinders at 0.025 mm axial intervals. This is a measured removal check;
 * the planner's separate complete-assembly envelope proves clearance between
 * samples. No approach is credited as removal before it is challenged. */
function replay(record: Receipt, cell: number) {
  const p = record.request.payload, b = p.stockBlock!
  const field = ZDexelField.fromBox({ minX: b.min.x, minY: b.min.y, minZ: b.min.z,
    maxX: b.max.x, maxY: b.max.y, maxZ: b.max.z }, cell, 6_000_000)
  for (const prior of p.clearSpacePredecessors ?? []) {
    for (let i = 1; i < prior.moves.length; i++) {
      if (prior.moves[i].type === 'rapid' || !isStockCuttingRole(effectiveMoveRole(prior.moves[i]))) continue
      for (const sweep of toolpathMovesToLinearSweeps([prior.moves[i - 1], prior.moves[i]], 0.001)) {
        removeSweep(field, { ...sweep, z0: sweep.z0 + prior.liftMm, z1: sweep.z1 + prior.liftMm }, prior.cutter)
      }
    }
  }
  const bands = p.tool.type === 'chamfer_mill' || p.tool.type === 'v_bit'
    ? Array.from({ length: Math.ceil(p.tool.diameter / (2 * Math.tan((p.tool.angleFromAxisDeg ?? 45) * Math.PI / 180)) / 0.025) + 1 }, (_, i) => {
      const z = i * 0.025
      return { z, diameter: Math.min(p.tool.diameter, (p.tool.tipDiameter ?? 0) + 2 * z * Math.tan((p.tool.angleFromAxisDeg ?? 45) * Math.PI / 180)) }
    }).filter(b => b.diameter > 0)
    : [{ z: 0, diameter: p.tool.diameter }]
  let approachVolume = 0, plungesIntoStock = 0, approachMoves = 0
  const moves = record.op.toolpathMoves
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i], previous = moves[i - 1]
    const approach = (m.role === 'rapid' || m.role === 'plunge' ||
      (m.role === 'lead_in' && m.x === previous.x && m.y === previous.y)) && m.z <= previous.z
    let removed = 0
    for (const sweep of toolpathMovesToLinearSweeps([previous, m], 0.001)) for (const band of bands) {
      removed += removeSweep(field, { ...sweep, z0: sweep.z0 + band.z, z1: sweep.z1 + band.z },
        { kind: 'flat', diameter: band.diameter }).removedVolumeMm3
    }
    if (approach) {
      approachMoves++
      approachVolume += removed
      if (m.z < previous.z && removed > 1e-8) plungesIntoStock++
    }
  }
  return { cellMm: field.cell, approachMoves, approachVolumeMm3: approachVolume, plungesIntoStock }
}

describe('production Generate receipts and stock replay', () => {
  for (const family of ['chamfer', 'contour-plunge']) {
    it(`${family}: every profile has air entry, overlap and an exit before retract`, () => {
      const after = receipt(`${family}-after`)
      expect(after.op.status).toBe('ready')
      expect(after.request.payload.params.entryPolicy).toBe('clear_space')
      const moves = after.op.toolpathMoves
      const starts = moves.flatMap((m, i) => m.role === 'lead_in' && moves[i - 1]?.role !== 'lead_in' ? [i] : [])
      expect(starts).toHaveLength(family === 'chamfer' ? 15 : 16)
      const radiusNotices = after.notices.filter(n => n.includes(`"${after.op.name}": Profile`) && n.includes('3D tangent arc entry radius'))
      // The production console folds repeated identical pass notices.
      expect(radiusNotices.reduce((count, note) => count + Number(/\((\d+) places\)$/.exec(note)?.[1] ?? 1), 0)).toBe(starts.length)
      for (const first of starts) {
        const descent = moves[first - 1]
        expect(descent.role).toBe('rapid')
        expect(moves[first].z).toBeLessThan(descent.z)
        let lastEntry = first
        while (moves[lastEntry + 1]?.role === 'lead_in') lastEntry++
        let exit = lastEntry + 1
        while (moves[exit]?.role === 'cut') exit++
        expect(moves[exit].role).toBe('lead_out')
        expect(moves.slice(first, lastEntry + 1).every((m, n) => m.z < moves[first + n - 1].z)).toBe(true)
        const anchor = moves[lastEntry]
        const radius = Math.hypot(anchor.x - descent.x, anchor.y - descent.y) / Math.SQRT2
        expect(radius).toBeGreaterThanOrEqual(0.75)
        expect(radius).toBeLessThanOrEqual(after.request.payload.tool.diameter + 1e-8)
        const closure = moves.slice(lastEntry + 1, exit).findLastIndex(m => Math.hypot(m.x - anchor.x, m.y - anchor.y) < 1e-8)
        expect(closure).toBeGreaterThan(0)
        expect(closure).toBeLessThan(exit - lastEntry - 2)
        let lastExit = exit
        while (moves[lastExit + 1]?.role === 'lead_out') lastExit++
        expect(moves[lastExit].z).toBe(descent.z)
        expect(moves[lastExit + 1].z).toBeGreaterThanOrEqual(moves[lastExit].z)
      }
    })
    it.each([0.1, 0.05])(`${family}: approach and descent remove nothing at %s mm cells`, { timeout: 120_000 }, cell => {
      const after = replay(receipt(`${family}-after`), cell)
      writeFileSync(`${dir}/round2-${family}-replay-${cell}.json`, JSON.stringify(after, null, 2))
      expect(after.approachMoves).toBeGreaterThan(0)
      expect(after.approachVolumeMm3).toBe(0)
      expect(after.plungesIntoStock).toBe(0)
    })
  }
  it('retains the production Contour ramp exactly, with no sideways entry or exit', () => {
    const before = receipt('contour-before'), after = receipt('contour-after')
    expect(after.op.toolpathMoves).toEqual(before.op.toolpathMoves)
    expect(after.notices.some(n => n.includes('profile ramp kept as the Z lead-in'))).toBe(true)
    expect(after.op.toolpathMoves.some(m => m.role === 'ramp')).toBe(true)
    expect(after.op.toolpathMoves.some(m => m.role === 'lead_in' || m.role === 'lead_out')).toBe(false)
  })
  it.each([0.1, 0.05])('ramped Contour approach removes no stock at %s mm cells', { timeout: 120_000 }, cell => {
    const result = replay(receipt('contour-after'), cell)
    writeFileSync(`${dir}/round2-contour-ramp-replay-${cell}.json`, JSON.stringify(result, null, 2))
    expect(result.approachVolumeMm3).toBe(0)
    expect(result.plungesIntoStock).toBe(0)
  })
  it('keeps every published vise-case move clear of all dispatched solids; old dispatch is a contact control', { timeout: 120_000 }, () => {
    const after = receipt('workholding')
    const before: Receipt = JSON.parse(readFileSync(fixturePath(`${dir}/round1-workholding.json`), 'utf8'))
    expect(after.op.status).toBe('ready')
    expect((after.op as unknown as { reachShortfall?: unknown }).reachShortfall).toBeUndefined()
    const jaw = after.scene!.find(g => g.name === 'moving-vise')!
    expect(jaw.workholding).toBe(false)
    expect(jaw.stockId).toBe(after.scene!.find(g => g.id === 'round2-jaw-outline')!.stockId)
    const input = prepareProfileClearSpace(after.request.payload).input!
    expect(input.workholding!.length).toBeGreaterThan(0)
    expect(after.notices.some(n => n.includes('entry radius 2.550 mm'))).toBe(true)
    const contacts = (moves: ToolpathMove[], allowance = input.workholdingAllowanceMm) => moves.flatMap((to, i) => {
      const report = checkProfileWorkholdingSweep({ ...input, workholdingAllowanceMm: allowance, from: moves[Math.max(0, i - 1)], to })
      return report.status === 'clear' ? [] : [{ index: i, role: to.role, ...report }]
    })
    const oldContacts = contacts(before.op.toolpathMoves), newContacts = contacts(after.op.toolpathMoves)
    const oldPhysicalContacts = contacts(before.op.toolpathMoves, 0)
    writeFileSync(`${dir}/round2-workholding-replay.json`, JSON.stringify({ oldContacts, oldPhysicalContacts, newContacts,
      beforeObstacleCount: before.request.payload.workholding?.length ?? 0, afterObstacleCount: input.workholding!.length }, null, 2))
    expect(newContacts).toEqual([])
    expect(oldContacts.length).toBeGreaterThan(0)
    expect(oldPhysicalContacts.length).toBeGreaterThan(0)
    expect(oldContacts.some(c => c.role === 'lead_in' || c.role === 'plunge' || c.role === 'rapid')).toBe(true)
    const stockReplay = { before: replay(before, 0.05), after: replay(after, 0.05) }
    writeFileSync(`${dir}/round2-workholding-stock-replay.json`, JSON.stringify(stockReplay, null, 2))
    expect(stockReplay.after.approachVolumeMm3).toBe(0)
    expect(stockReplay.after.plungesIntoStock).toBe(0)
  })
  it('measures the authored Contour vertical lead as a stock plunge control', { timeout: 120_000 }, () => {
    const before = replay(receipt('contour-plunge-before'), 0.05)
    writeFileSync(`${dir}/round2-contour-plunge-before-replay.json`, JSON.stringify(before, null, 2))
    expect(before.plungesIntoStock).toBeGreaterThan(0)
  })
  it('reproduces the fixture plate operator Plunge test cutting stock', { timeout: 120_000 }, () => {
    const before = replay(receipt('chamfer-before'), 0.05)
    writeFileSync(`${dir}/round2-chamfer-before-replay.json`, JSON.stringify(before, null, 2))
    expect(before.plungesIntoStock).toBeGreaterThan(0)
    expect(before.approachVolumeMm3).toBeGreaterThan(0)
  })
})
