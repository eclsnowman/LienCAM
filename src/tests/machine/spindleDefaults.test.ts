import { expect, it } from 'vitest'
import { createSampleMachine } from '../../lib/machine/sampleMachine'
import { withSpindleDefaults } from '../../lib/machine/spindleDefaults'

it('fills a machine with no spindle range, so it never reads "not set"', () => {
  const m = withSpindleDefaults({ ...createSampleMachine(), minSpindleRpm: undefined, maxSpindleRpm: undefined })
  expect(m.minSpindleRpm).toBe(8000)
  expect(m.maxSpindleRpm).toBe(24000)
})

it('never overwrites a range the library or the user set', () => {
  const set = { ...createSampleMachine(), minSpindleRpm: 1000, maxSpindleRpm: 10000 }
  expect(withSpindleDefaults(set)).toBe(set)
})

it('keeps a published max and picks a minimum under it', () => {
  const m = withSpindleDefaults({ ...createSampleMachine(), minSpindleRpm: undefined, maxSpindleRpm: 10000 })
  expect(m.maxSpindleRpm).toBe(10000)
  expect(m.minSpindleRpm).toBe(3300)
})
