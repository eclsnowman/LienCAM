// Simulate audit (restore lane): the section plane starts in the stock and its slider spans the
// stock; Owner 2026-11-08 C11: Results names the actual scope once the run is finished.
import { describe, expect, it } from 'vitest'
import { SECTION_FALLBACK, sectionOnPatchFor, sectionRangeOf } from '../../ui2/view/sectionRange'
import { resultsSummary } from '../../ui2/simulate/SimulationCard'

const box = { min: { x: 10, y: -20, z: -12 }, max: { x: 110, y: 40, z: 0 } }

describe('Simulate audit: Section starts where the stock is', () => {
  it('the slider spans the stock with a margin on each axis', () => {
    expect(sectionRangeOf(box, 'x')).toEqual({ min: 0, max: 120, mid: 60 })
    expect(sectionRangeOf(box, 'y')).toEqual({ min: -26, max: 46, mid: 10 })
    expect(sectionRangeOf(box, 'z')).toEqual({ min: -17, max: 5, mid: -6 })
  })
  it('turning Section on moves a plane outside the stock to its middle', () => {
    expect(sectionOnPatchFor(box, { sectionAxis: 'x', sectionPosition: 0 }, true)).toEqual({ sectionEnabled: true, sectionAxis: 'x', sectionPosition: 60 })
  })
  it('a plane the operator placed inside the stock stays', () => {
    expect(sectionOnPatchFor(box, { sectionAxis: 'x', sectionPosition: 30 }, true)).toEqual({ sectionEnabled: true, sectionAxis: 'x' })
  })
  it('turning Section off also stops dragging', () => {
    expect(sectionOnPatchFor(box, { sectionAxis: 'x', sectionPosition: 30 }, false)).toEqual({ sectionEnabled: false, sectionDragEnabled: false })
  })
  it('with no stock the fallback range is kept and the plane is not moved', () => {
    expect(sectionRangeOf(null, 'x')).toEqual({ ...SECTION_FALLBACK, mid: 0 })
    expect(sectionOnPatchFor(null, { sectionAxis: 'y', sectionPosition: 7 }, true)).toEqual({ sectionEnabled: true, sectionAxis: 'y' })
  })
})

describe('Simulate audit: Results header word', () => {
  const t = (k: 'sumSoFar' | 'sumDoneOperation' | 'sumDoneSetup' | 'sumDoneJob') => k
  it('nothing before a run, "so far" while playing, "selected setup" at the end', () => {
    expect(resultsSummary({ idle: true, positionMs: 0, totalMs: 0 }, t)).toBe('')
    expect(resultsSummary({ idle: false, positionMs: 1000, totalMs: 408000 }, t)).toBe('sumSoFar')
    expect(resultsSummary({ idle: false, positionMs: 408000, totalMs: 408000 }, t)).toBe('sumDoneSetup')
  })
})
