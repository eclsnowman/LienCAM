import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import { chainOf, expectStillNeverCuts, isCensusRow, isDeclaredChain, planCensus, type Row } from './insideCornerNoWallCut.wo3442.shared'

// The default-mode 2D adaptive benchmark chains of the WO-3442 census, in a file of their own so
// they plan on their own worker with their own 240 s deadline.
const includes = (id: string) => !isDeclaredChain(id)
let rows: Row[] = []
beforeAll(async () => { rows = await planCensus(id => !id.endsWith('-declared')) }, 240_000)

it('every default-mode benchmark chain that never cut its wall still never cuts it, at any floor', () => {
  expect(rows.length).toBeGreaterThan(0)
  const old = JSON.parse(readFileSync(fixturePath('src/tests/fixtures/WO-3442/old-paths.json'), 'utf8')) as Row[]
  expectStillNeverCuts(old, rows, name => isCensusRow(name) && includes(chainOf(name)))
})
