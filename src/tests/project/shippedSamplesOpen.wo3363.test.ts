import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrateProjectData, OldSketchShapeError } from '../../store/migrations/projectMigrations'

// WO-3363: WO-3357 (schema 20) refuses a project whose part holds an old one-layer sketch
// (ADR-0040: no migration, a plain refusal naming the parts), and two shipped samples still
// held one, so the app refused its own examples. `migrateProjectData` is the exact call the
// production open path makes (src/store/index.ts, loadProjectFromFile) and the exact seam that
// throws the refusal. Every sample we ship must pass it, so the next shape change cannot ship a
// sample the app refuses.
// The starter kit (examples/) and the in-app Help walkthroughs (public/help/) ship too
// (tools/release/manifest.json): the Open button and the Help page open them the same way.
const SAMPLE_DIRS = ['Example Projects', 'Sample Parts', 'examples', join('public', 'help')]
const samples = SAMPLE_DIRS.flatMap(dir =>
  (readdirSync(dir, { recursive: true }) as string[]).filter(name => name.endsWith('.camproject')).map(name => join(dir, name)))

type Sketchish = {
  id?: string
  layerId?: unknown
  layers?: Array<{ id?: unknown; name?: unknown; color?: unknown }>
  currentLayerId?: unknown
}
const sketchesOf = (project: { geometry?: Array<{ sketches?: Sketchish[] }> }) =>
  (project.geometry ?? []).flatMap(row => row.sketches ?? [])

describe('WO-3363 every shipped sample opens', () => {
  it('finds the shipped samples', () => {
    // 20 in the private tree; the public export drops the private Feature Tour project
    // (tools/release/manifest.json, WO-2545), so the floor is what both trees ship.
    expect(samples.length).toBeGreaterThanOrEqual(19)
  })

  it.each(samples)('%s opens through the production migration path', file => {
    const project = migrateProjectData(JSON.parse(readFileSync(file, 'utf8')))
    expect(project.schemaVersion).toBeGreaterThanOrEqual(20)
    for (const sketch of sketchesOf(project)) {
      // WO-3357 shape: a non-empty layer list, and the current layer is one of them.
      expect(Array.isArray(sketch.layers)).toBe(true)
      expect(sketch.layers!.length).toBeGreaterThan(0)
      expect(sketch.layers!.map(layer => layer.id)).toContain(sketch.currentLayerId)
      for (const layer of sketch.layers!) {
        expect(typeof layer.id).toBe('string')
        expect(typeof layer.name).toBe('string')
        expect(typeof layer.color).toBe('string')
      }
      expect('layerId' in sketch).toBe(false)
    }
  })

  it('still refuses an old one-layer sketch, so the samples above are the reason they open', () => {
    // Full Suite is the sample WO-3357 actually refused (one sketch, old shape).
    const stale = JSON.parse(readFileSync(samples.find(file => file.includes('Full Suite'))!, 'utf8'))
    const sketches = sketchesOf(stale)
    expect(sketches.length).toBeGreaterThan(0)
    for (const sketch of sketches) delete sketch.layers
    stale.schemaVersion = 19
    expect(() => migrateProjectData(stale)).toThrow(OldSketchShapeError)
  })
})
