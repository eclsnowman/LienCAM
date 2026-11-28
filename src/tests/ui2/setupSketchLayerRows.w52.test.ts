// W5-2 (rc1, Architect): the gear-pair example is all 2D drawings made in Sketch. Setup's Parts list
// skipped every Sketch drawing, so none had a layer row and Convert to model (the layer row's menu
// and card) could not be reached in the New UI. Every free 2D drawing now lists with its layer rows,
// like an imported DXF/SVG; a Design part's own flat profile stays under its part (C-21).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildSetupBrowserModel, type SetupBrowserRow } from '../../store/slices/setup'
import type { Project } from '../../types'

const flat = (rows: readonly SetupBrowserRow[]): SetupBrowserRow[] => rows.flatMap(r => [r, ...flat(r.children)])

describe('every 2D drawing has its Setup layer rows', () => {
  it('lists each gear-pair sketch with a layer row per drawing layer (none before the fix)', () => {
    const project = JSON.parse(readFileSync('examples/08-gear-pair/gear-pair.camproject', 'utf8')) as Project
    const rows = flat(buildSetupBrowserModel(project).parts)
    const sketches = project.geometry.filter(g => g.format === 'sketch')
    expect(sketches.length).toBe(6)
    for (const g of sketches) {
      expect(rows.find(r => r.kind === 'part' && r.refId === g.id)?.facts.canEditInSketch, g.name).toBe(true)
      expect(rows.filter(r => r.kind === 'layer' && r.parentRefId === g.id).map(r => r.refId), g.name)
        .toEqual((g.layers2d ?? []).map(l => l.id))
    }
    expect(buildSetupBrowserModel(project).counts.parts).toBe(6)
  })
})
