// @vitest-environment jsdom
//
// Audit A5: the Extrude card showed the sketch twice, as "Profile: Sketch on XY"
// and "Sketch: Sketch on XY" on adjacent rows. Revolve did the same. The Sketch
// row names the sketch, so the Profile row now says which regions are used:
// "Whole sketch", or "2 of 3 regions" after picking some.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { ProfileRegion } from '../../geom/geom-service'
import { CommandHistory, FeatureDag } from '../../doc'
import { ExtrudeDialog } from '../../components/model3d/dialogs/ExtrudeDialog'
import { RevolveDialog } from '../../components/model3d/dialogs/RevolveDialog'
import { getRunningCard } from '../../components/model3d/runtime/runningCard'
import { regionProfileSelector } from '../../components/model3d/workbench/regionSelector'

afterEach(cleanup)

const XY = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }

function square(id: string, x: number): ProfileRegion {
  return {
    sketchId: 'SK1', plane: XY,
    loops: [[
      { kind: 'line', a: [x, 0], b: [x + 10, 0], srcId: `${id}.0` },
      { kind: 'line', a: [x + 10, 0], b: [x + 10, 10], srcId: `${id}.1` },
      { kind: 'line', a: [x + 10, 10], b: [x, 10], srcId: `${id}.2` },
      { kind: 'line', a: [x, 10], b: [x, 0], srcId: `${id}.3` },
    ]],
  }
}

function twoRegionSketch(): { dag: FeatureDag; history: CommandHistory } {
  const dag = new FeatureDag()
  const regions = [square('a', 0), square('b', 20)]
  dag.insertNode({ id: 'SK1', kind: 'sketch', payload: { name: 'Sketch on XY', profile: regions[0], regions } })
  return { dag, history: new CommandHistory(dag) }
}

const OPTIONS = [{ id: 'SK1', label: 'Sketch on XY' }]

function cardRows(): { profile: unknown; sketch: unknown } {
  const fields = getRunningCard()?.sections.flatMap((section) => section.fields) ?? []
  const value = (id: string) => (fields.find((field) => field.id === id) as { value?: unknown } | undefined)?.value
  return { profile: value('profile'), sketch: value('sketch') }
}

describe('A5: the Profile row says which regions, the Sketch row names the sketch', () => {
  it('Extrude', () => {
    render(<ExtrudeDialog {...twoRegionSketch()} mode="create" sketchOptions={OPTIONS} onApplied={() => {}} onClose={() => {}} />)
    const rows = cardRows()
    expect(rows.sketch).toBe('SK1')
    expect(rows.profile).toBe('Whole sketch')
  })

  it('Revolve', () => {
    render(<RevolveDialog {...twoRegionSketch()} mode="create" sketchOptions={OPTIONS} onApplied={() => {}} onClose={() => {}} />)
    const rows = cardRows()
    expect(rows.sketch).toBe('SK1')
    expect(rows.profile).toBe('Whole sketch')
  })

  it('Extrude after picking one of two regions', () => {
    const doc = twoRegionSketch()
    const regions = doc.dag.getNode('SK1')?.payload.regions as ProfileRegion[]
    doc.dag.insertNode({ id: 'E1', kind: 'feature', consumes: ['SK1'], payload: { opType: 'extrude', name: 'Extrude 1', sketchId: 'SK1', profileSelector: regionProfileSelector(regions[1]), distance: 5 } })
    render(<ExtrudeDialog {...doc} mode="edit" featureId="E1" sketchOptions={OPTIONS} onApplied={() => {}} onClose={() => {}} />)
    expect(cardRows().profile).toBe('1 of 2 regions')
  })
})
