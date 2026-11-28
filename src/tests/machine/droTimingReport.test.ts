import { expect, it } from 'vitest'
import { buildDroTimingReport } from '../../../tools/dro-timing-report.mjs'

// The bridge Stopwatch and the browser clock share no origin and drift apart.
// The report must align them from the data alone and still give true ages.
it('aligns a drifting bridge clock and reports ages, gaps and bands', () => {
  const samples = []
  let worstTrueAge = 0
  for (let i = 0; i < 2000; i++) {
    const appRead = 10_000 + i * 25 // 40 Hz for 50 s
    const bridgeRead = 5_000_000 + appRead * (1 + 100e-6) // +100 ppm drift
    const transit = 0.2 + (i % 7) * 0.3 // never below 0.2 ms
    const delay = i % 50 === 0 ? 90 : 12 // occasional busy frame
    const paintedAt = appRead + transit + delay
    worstTrueAge = Math.max(worstTrueAge, paintedAt - appRead)
    samples.push({ seq: i * 2 + 1, readAtMs: bridgeRead, receivedAt: appRead + transit, replaced: 0,
      deliveredAt: appRead + transit + 1, appliedAt: appRead + transit + 2, state: 'run', feedMmMin: 1200,
      machine: { x: i * 0.5, y: 0, z: 0 }, work: { x: i * 0.5, y: 0, z: 0 },
      committedAt: appRead + transit + 3, frameAt: paintedAt - 1, paintedAt, superseded: false })
  }
  const report = buildDroTimingReport({ kind: 'liencam-dro-timing', version: 1, clock: 'epoch-ms-high-res',
    startedAt: 0, exportedAt: 0, overflow: 0, samples, mismatches: [] }, { maxAgeMs: 100, maxGapMs: 50 })
  // Ages are measured from read plus the fastest transit (0.2 ms here).
  expect(Math.abs(report.ageReadToPaintMs.worst! - (worstTrueAge - 0.2))).toBeLessThanOrEqual(0.15)
  expect(report.sequence).toMatchObject({ backwards: 0, skippedReads: 1999 })
  expect(report.updatesPerSecond).toBeCloseTo(40, 0)
  // 0.5 mm per 25 ms = 1200 mm/min: every moving paint is in the 600-3000 band.
  expect(report.bands.find(b => b.band === 'feed')!.painted).toBeGreaterThan(1990)
  // The busy frames make one 25 + 78 ms gap.
  expect(report.longestVisibleGapMs).toBeCloseTo(103, 0)
  expect(report.failures).toHaveLength(1)
  expect(report.failures[0]).toMatch(/^longest visible gap 103(\.\d)? ms > 50 ms$/)
})
