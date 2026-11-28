import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { classifyLeadRun } from '../../kernel/entry/leads'
import { buildChamferToolpath } from '../../lib/cam/chamfer2d'
import type { ChamferWorkerPayload } from '../../lib/cam/types'

it('fixture plate production dispatch: one hole gets a free-space entry', { timeout: 120000 }, () => {
  const p = JSON.parse(readFileSync(fixturePath('src/tests/fixtures/entry-exit-shared/chamfer-after.json'), 'utf8')).request.payload as ChamferWorkerPayload
  p.params = { ...p.params, loopIds: [p.loops[1].id], tipOffset: 0.5, entryPolicy: 'clear_space' }
  const counts: Record<string, number> = {}, first: Record<string, unknown> = {}
  const notes: string[] = []
  const moves = buildChamferToolpath(p, undefined, n => notes.push(n), e => {
    const key = `${e.stage}:${e.report?.status}:${e.report?.blocker?.component}`
    counts[key] = (counts[key] ?? 0) + 1
    first[key] ??= e
  })
  writeFileSync('.test-scratch/src/tests/evidence/entry-exit-shared/fixture-probe.json', JSON.stringify({ counts, first, notes, moves }, null, 2))
  expect(notes.filter(n => n.includes('ramp entry'))).toEqual([])
  const entry = moves.filter(m => m.role === 'lead_in')
  const exit = moves.filter(m => m.role === 'lead_out')
  expect(entry.length).toBeGreaterThan(2)
  expect(exit.length).toBeGreaterThan(2)
  expect(classifyLeadRun(entry[0], entry.slice(1))).toBe('helix')
  const anchor = entry.at(-1)!, previous = entry.at(-2)!
  const next = moves.find(m => m.role === 'cut' && Math.hypot(m.x - anchor.x, m.y - anchor.y) > 1e-8)!
  const a = { x: anchor.x - previous.x, y: anchor.y - previous.y }, b = { x: next.x - anchor.x, y: next.y - anchor.y }
  expect((a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y))).toBeGreaterThan(0.99)
})
