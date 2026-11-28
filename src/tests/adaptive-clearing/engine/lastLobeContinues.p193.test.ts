// P1-93 (owner 11-22, Full Suite Setup 2 "X part - 6mm rough"): "It was working its way into an area, then
// retracted for no reason I can see, to then helix back into the area it was heading ... Why did it not just
// continue to adapt into the lobe like it did in all other of the lobes?"
// The fixture is the X-shaped centre pocket's 2D level request exactly as the 3D rougher made it (one depth; all
// four depths were the same). Before the fix the walk ended on distance alone after one dud start, with the last
// lobe (65.6 mm2) standing, and the re-seed lifted and helixed into it.
import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { getFragmentationCensus, processFeature, setFragmentationCensus } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'

it('the last lobe of the X pocket is cut by continuing: one entry, no lift-and-helix re-seed', { timeout: 120_000 }, async () => {
  await ensureEngineClipperReady()
  // Typed arrays went through JSON as {"0":..,"1":..}: give them back as Float32Array.
  const revive = (_k: string, v: unknown): unknown => {
    if (v && typeof v === 'object' && !Array.isArray(v) && '0' in (v as object)) {
      const keys = Object.keys(v as object)
      if (keys.length > 8 && keys.every((k, i) => k === String(i))) return Float32Array.from(Object.values(v as Record<string, number>))
    }
    return v
  }
  const req = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../fixtures/p1-93/xpart-centre-pocket-level.json'), 'utf8'), revive) as { feature: never; params: never }
  const warn = console.warn
  console.warn = () => {}
  setFragmentationCensus(true)
  let res: ReturnType<typeof processFeature>
  try { res = processFeature(req.feature, req.params) } finally { console.warn = warn; setFragmentationCensus(false) }
  const entries = res.passes.filter(p => p.type === 'entry')
  const lifts = res.passes.filter(p => (p as { jumpType?: number }).jumpType === 2)
  const reseeds = (getFragmentationCensus() as unknown as { reseeds: Array<{ outcome: string; cause: string }> }).reseeds
  expect(entries, 'entries (the first helix only)').toHaveLength(1)
  expect(reseeds.filter(r => r.outcome !== 'stop'), 're-seeds that re-enter the pocket').toEqual([])
  // Guards: no new lifts for it, and nothing more left standing than before (35.35 mm2 of finish rim).
  expect(lifts.length, 'lifts inside the pocket (3 before the fix)').toBeLessThanOrEqual(3)
  expect(res.stats.residualArea).toBeLessThan(35.5)
})