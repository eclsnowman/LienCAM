import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

// Spec Q1 / P1-97: test the operator's Generate, including the modeled-body
// input, links and fitted arcs, against the independently rebuilt B-rep.
it('keeps the 6 mm r1 bull Scallop outside the Knob within 0.05 mm', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'p197-regression-'))
  const result = process.env.P197_RESULT ?? path.join(scratch, 'result.json')
  try {
    const run = promisify(execFile)(process.execPath, [
      'docs/planning/evidence/p1-97-knob-bull-scallop/measure.mjs',
      process.cwd(), 'scallop_3d', 'bull_nose',
    ], {
      env: { ...process.env, PART: 'knob', I2_ONLY: '1', RESULT: result, FAST: '', PHASE: 'head', NO_OWN_MESH: '1' },
      timeout: 1_800_000,
      maxBuffer: 2 * 1024 * 1024,
    })
    run.child.stdout?.on('data', data => console.log(String(data).trim()))
    await run
    const row = JSON.parse(await readFile(result, 'utf8'))
    console.log('P1-97 Generate:', JSON.stringify(row))
    expect(row.status, row.error).toBe('ready')
    expect(row.I2.poses).toBeGreaterThan(0)
    expect(row.I2.operationToleranceMm).toBe(0.05)
    expect(row.I2.normalThresholdContacts).toBe(0)
    expect(row.lifts.lifts).toBeLessThanOrEqual(26)
    expect(row.arcs).toBeGreaterThan(0)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}, 1_860_000)
