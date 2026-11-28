import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

// P1-115 / spec P3, P12, Q1: production Generate must protect the actual B-rep,
// including its fitted arcs and links. P197_DISPLAY_CONTROL=1 restores only
// display acquisition in Vite memory; it must fail the same contact assertion.
it('keeps modeled Parallel outside the Knob within the unchanged 0.05 mm tolerance', async () => {
  const parent = path.resolve('.test-scratch')
  await mkdir(parent, { recursive: true })
  const scratch = await mkdtemp(path.join(parent, 'p1115-contact-'))
  const result = process.env.P1115_RESULT ?? path.join(scratch, 'result.json')
  try {
    await promisify(execFile)(process.execPath, [
      'docs/planning/evidence/p1-97-knob-bull-scallop/measure.mjs',
      process.cwd(), 'parallel_3d', 'bull_nose',
    ], {
      env: { ...process.env, TMPDIR: parent, PART: 'knob', I2_ONLY: '1',
        RESULT: result, DUMP: process.env.P1115_MOVES ?? path.join(scratch, 'moves.json'),
        FAST: '', PHASE: 'head', NO_OWN_MESH: '1' },
      timeout: 1_800_000,
      maxBuffer: 2 * 1024 * 1024,
    })
    const row = JSON.parse(await readFile(result, 'utf8'))
    console.log('P1-115:', JSON.stringify({ status: row.status, poses: row.I2?.poses,
      contacts: row.I2?.normalThresholdContacts, moves: row.moves, arcs: row.arcs }))
    expect(row.status, row.error).toBe('ready')
    expect(row.I2.poses).toBeGreaterThan(0)
    expect(row.I2.operationToleranceMm).toBe(0.05)
    expect(row.I2.totalBudgetMm).toBe(0.05)
    expect(row.I2.modeled.tessellationDeflectionMm).toBe(0.001)
    expect(row.I2.normalThresholdContacts).toBe(0)
    expect(row.arcs).toBeGreaterThan(0)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}, 1_860_000)
