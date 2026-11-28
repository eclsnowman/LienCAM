// P1-FREEZE: the height-plan preview re-reads the part and re-fingerprints the
// geometry on every project change. Both answers are cached by input identity;
// the cached answers must equal the uncached ones and never share a buffer a
// caller could transfer to a worker.
import { describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry, ModelBodyDisplay } from '../../types'
import { resolveAdaptive3dPartSource } from '../../cam3d/integration/adaptive3dPartSource'
import { smartHeightEvidenceFingerprint } from '../../lib/cam/smartHeights/adaptive3d'
import { sanitizeTriangleMesh } from '../../cam3d/input/sanitize'

vi.mock('../../cam3d/input/sanitize', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/input/sanitize')>()
  return typedMock<typeof import('../../cam3d/input/sanitize')>({ ...actual, sanitizeTriangleMesh: vi.fn(actual.sanitizeTriangleMesh) })
})

function cubeDisplay(size: number): ModelBodyDisplay {
  const positions: number[] = []
  for (const x of [0, size]) for (const y of [0, size]) for (const z of [0, size]) positions.push(x, y, z)
  // Outward-wound closed cube over vertex index (x*4 + y*2 + z).
  const indices = [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]
  return { positions, normals: [], indices, edgePositions: [], edgeOffsets: [], bbox: { min: [0, 0, 0], max: [size, size, size] } }
}

const geoOf = (display: ModelBodyDisplay) => ({
  id: 'm', name: 'm', filename: 'm', type: 'model', format: 'model', modelItemId: 'item', loaded: true,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  modelBody: { ref: { bodyId: 'b', lineageId: 'b', stableIds: [], version: 1 }, display },
}) as unknown as ImportedGeometry
const records = [{ modelItemId: 'item', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }]

describe('P1-FREEZE plan preview caches', () => {
  it('a cached part mesh equals a fresh one, owns its buffers, and an edited, edited-in-place or moved part is never stale', () => {
    const geo = geoOf(cubeDisplay(10))
    const first = resolveAdaptive3dPartSource(geo, records).partMesh
    const expected = Array.from(first.positions)
    // A caller transfers the first mesh to a worker: its buffers detach.
    structuredClone(first.positions, { transfer: [first.positions.buffer as ArrayBuffer] })
    const again = resolveAdaptive3dPartSource(geo, records).partMesh
    // The same display is sanitized once, however often the preview asks.
    expect(sanitizeTriangleMesh).toHaveBeenCalledTimes(1)
    expect(again.positions.length).toBe(24)
    expect(Array.from(again.positions)).toEqual(expected)
    // An edited, re-imported or re-scaled part is a new display payload on the same
    // geometry id: it is prepared again, never served the old mesh.
    const edited = resolveAdaptive3dPartSource(geoOf(cubeDisplay(20)), records).partMesh
    expect(sanitizeTriangleMesh).toHaveBeenCalledTimes(2)
    expect(edited.bounds.max).toEqual([20, 20, 20])
    // WO-3126: identity never proves currency. An in-place edit of the same display
    // (same arrays, same lengths) is seen and prepared again.
    const live = geo.modelBody!.display!
    for (let i = 0; i < live.positions.length; i++) live.positions[i] *= 3
    expect(resolveAdaptive3dPartSource(geo, records).partMesh.bounds.max).toEqual([30, 30, 30])
    expect(sanitizeTriangleMesh).toHaveBeenCalledTimes(3)
    // A moved or rotated body: the pose is read fresh on every call, not cached.
    const moved = [{ ...records[0], position: { x: 5, y: 6, z: 7 }, rotation: { x: 0, y: 0, z: 30 } }]
    expect(resolveAdaptive3dPartSource(geo, moved)).toMatchObject({ position: { x: 5, y: 6, z: 7 }, rotation: { x: 0, y: 0, z: 30 } })
  })

  it('a memoized fingerprint equals the value hash and changes with any value', () => {
    const big = Array.from({ length: 3000 }, (_, i) => i * 0.5)
    const value = { geometry: { display: { positions: big } }, z: 1 }
    const first = smartHeightEvidenceFingerprint(value)
    expect(smartHeightEvidenceFingerprint(value)).toBe(first)
    // Same values in new objects (no identity shared) give the same answer.
    expect(smartHeightEvidenceFingerprint({ z: 1, geometry: { display: { positions: [...big] } } })).toBe(first)
    expect(smartHeightEvidenceFingerprint({ ...value, z: 2 })).not.toBe(first)
    const moved = [...big]; moved[1500] += 1
    expect(smartHeightEvidenceFingerprint({ geometry: { display: { positions: moved } }, z: 1 })).not.toBe(first)
    expect(smartHeightEvidenceFingerprint({ ...value, geometry: { display: { positions: Float32Array.from(big) } } })).toBe(first)
    // WO-3126: an in-place edit of the very same large array changes the answer,
    // and editing it back restores it.
    big[2999] += 1
    expect(smartHeightEvidenceFingerprint(value)).not.toBe(first)
    big[2999] -= 1
    expect(smartHeightEvidenceFingerprint(value)).toBe(first)
    const typed = Float32Array.from(big), typedValue = { geometry: { display: { positions: typed } }, z: 1 }
    expect(smartHeightEvidenceFingerprint(typedValue)).toBe(first)
    typed[0] = 7
    expect(smartHeightEvidenceFingerprint(typedValue)).not.toBe(first)
  })
})
