import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

// P1-115 / spec L6, P3: when later passes are omitted, the operation must lift
// vertically from the last retained cut, then pass the independent B-rep ruler.
it('finishes modeled Medallion Waterline with a vertical departure from the retained pass', async () => {
  const parent = path.resolve('.test-scratch')
  await mkdir(parent, { recursive: true })
  const scratch = await mkdtemp(path.join(parent, 'p1115-terminal-'))
  const result = process.env.P1115_TERMINAL_RESULT ?? path.join(scratch, 'result.json')
  const dump = process.env.P1115_TERMINAL_MOVES ?? path.join(scratch, 'moves.json')
  try {
    await promisify(execFile)(process.execPath, [
      'docs/planning/evidence/p1-97-knob-bull-scallop/measure.mjs',
      process.cwd(), 'waterline_3d', 'bull_nose',
    ], {
      env: { ...process.env, TMPDIR: parent, PART: 'medallion', I2_ONLY: '1',
        RESULT: result, DUMP: dump, FAST: '', PHASE: 'head', NO_OWN_MESH: '1', P197_ANALYSIS_VIEWPORT: '1' },
      timeout: 1_800_000,
      maxBuffer: 2 * 1024 * 1024,
    })
    const row = JSON.parse(await readFile(result, 'utf8'))
    expect(row.status, row.error).toBe('ready')
    expect(row.I2.poses).toBeGreaterThan(0)
    expect(row.I2.operationToleranceMm).toBe(0.05)
    expect(row.I2.normalThresholdContacts).toBe(0)
    const moves = JSON.parse(await readFile(dump, 'utf8'))
    const a = moves.at(-2), b = moves.at(-1)
    expect(b.x).toBe(a.x)
    expect(b.y).toBe(a.y)
    expect(b.z).toBeGreaterThan(a.z)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}, 1_860_000)
