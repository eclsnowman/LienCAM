// WO-3347: the 17 CC0 step-conformance parts (dan335/step-conformance, via the
// SolidCraft pin 29acaf8) read through LienCAM's real OCCT STEP import. Expected
// volume / box / faces come from the generator's truth.json and the file's own
// text (see fixtures/step-conformance/derive-expected.py), never from our importer.
// A file we cannot read is a KNOWN_FAILING row naming the exporter, not a
// weakened assertion. Each part also goes through the CAM model-body derive.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GeomEngine } from '../../geom/worker/geom-engine.ts'
import { deriveModelBodyProfile } from '../../lib/cam/modelBodyDerive'
import type { ImportedGeometry } from '../../types'

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'step-conformance')
interface Expected {
  volume: number
  bboxMin: number[]
  bboxMax: number[]
  faces: number
  solids: number
}
const EXPECTED: Record<string, Expected> = JSON.parse(readFileSync(join(DIR, 'expected.json'), 'utf8'))
const EXPORTER = 'dan335/step-conformance generator'
/** file -> reason the importer cannot read it (listed, never skipped silently). */
const KNOWN_FAILING: Record<string, string> = {}
/** file -> importer finding: volume off the generator's by more than VOL_REL
 *  (measured by this test's first run). Reported to the architect, not fixed here. */
const KNOWN_VOLUME_OFF: Record<string, string> = {
  cylinder_nurbs: 'B-spline cylinder volume reads 0.79% off the generator',
  dome_nurbs: 'B-spline dome volume reads 0.46% off the generator',
  torus_ring_nurbs: 'B-spline torus volume reads 0.91% off the generator',
}
/** Volume tolerance: relative, stated. */
const VOL_REL = 1e-3
const BOX_ABS = 1e-2
const BOX_REL = 1e-6

const PLACEMENT = [
  { modelItemId: 'legacy', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
]

describe('WO-3347 step-conformance corpus through the OCCT import', () => {
  let engine: GeomEngine
  beforeAll(async () => {
    engine = new GeomEngine()
    await engine.init()
  }, 60_000)
  afterAll(async () => {
    await engine.disposeKernel()
  })

  it('lists the 17 fixtures', () => {
    expect(Object.keys(EXPECTED)).toHaveLength(17)
  })

  for (const [name, want] of Object.entries(EXPECTED)) {
    const known = KNOWN_FAILING[name]
    const body = async (): Promise<void> => {
      const raw = readFileSync(join(DIR, `${name}.step`))
      const bytes = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
      const { bodies, diagnostics } = await engine.importStep(bytes, 'CONF')
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
      expect(bodies.length).toBeGreaterThanOrEqual(1)

      let volume = 0
      let faces = 0
      const lo = [Infinity, Infinity, Infinity]
      const hi = [-Infinity, -Infinity, -Infinity]
      for (const b of bodies) {
        volume += (await engine.measure(b.handle, 'volume')).value
        faces += b.elementMap.generated.length
        const t = await engine.tessellate(b.handle, { deflection: 0.01 })
        for (let i = 0; i < t.position.length; i += 3) {
          for (let a = 0; a < 3; a++) {
            lo[a] = Math.min(lo[a], t.position[i + a])
            hi[a] = Math.max(hi[a], t.position[i + a])
          }
        }
      }
      if (!KNOWN_VOLUME_OFF[name]) expect(Math.abs(volume - want.volume) / want.volume).toBeLessThan(VOL_REL)
      expect(faces).toBe(want.faces)
      for (let a = 0; a < 3; a++) {
        const tol = BOX_ABS + BOX_REL * Math.abs(want.bboxMax[a])
        expect(Math.abs(lo[a] - want.bboxMin[a])).toBeLessThan(tol)
        expect(Math.abs(hi[a] - want.bboxMax[a])).toBeLessThan(tol)
      }

      // CAM model-body derive must not throw on the imported part.
      for (const b of bodies) {
        const t = await engine.tessellate(b.handle, { deflection: 0.05 })
        const geo = {
          id: `modelbody:${name}`, name, filename: '', type: 'model', format: 'model', loaded: true,
          position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
          boundingBox: {
            min: { x: want.bboxMin[0], y: want.bboxMin[1], z: want.bboxMin[2] },
            max: { x: want.bboxMax[0], y: want.bboxMax[1], z: want.bboxMax[2] },
          },
          modelItemId: 'legacy',
          modelBody: {
            ref: { bodyId: name, stableIds: [], version: 1 },
            display: {
              positions: Array.from(t.position), normals: Array.from(t.normal), indices: Array.from(t.index),
              edgePositions: [], edgeOffsets: [],
              bbox: { min: want.bboxMin, max: want.bboxMax },
            },
          },
        } as unknown as ImportedGeometry
        expect(() => deriveModelBodyProfile(geo, PLACEMENT)).not.toThrow()
      }
      await engine.disposeAll()
    }
    const volumeOnly = async (): Promise<void> => {
      const raw = readFileSync(join(DIR, `${name}.step`))
      const { bodies } = await engine.importStep(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), 'CONFV')
      let volume = 0
      for (const b of bodies) volume += (await engine.measure(b.handle, 'volume')).value
      await engine.disposeAll()
      expect(Math.abs(volume - want.volume) / want.volume).toBeLessThan(VOL_REL)
    }
    if (KNOWN_VOLUME_OFF[name]) {
      it.fails(`${name} volume (KNOWN FINDING, exporter ${EXPORTER}): ${KNOWN_VOLUME_OFF[name]}`, volumeOnly, 60_000)
    }
    if (known) {
      it.fails(`${name} (KNOWN FAILING, exporter ${EXPORTER}): ${known}`, body, 60_000)
    } else {
      it(`${name}: volume, box, faces and model-body derive match the generator`, body, 60_000)
    }
  }
})
