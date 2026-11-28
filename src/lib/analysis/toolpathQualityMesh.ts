// Safety distances need machining geometry, not the coarser display triangles.
import type { ImportedGeometry, Setup, Vec3 } from '../../types'
import { loadCachedStep } from '../stepCache'
import { secondSideTurn } from '../cam/flipSetup'
import type { StepTessellator } from '../../cam3d/input/types'
import { importStepToPartMesh } from '../../cam3d/input/step'
import { partSourceAsSetupHoldsIt } from '../../cam3d/integration/adaptive3dPartSource'
import { worldBakedMesh } from '../cam/booleanMeshModel'
import type { SecondSideTurn } from '../cam/flipSetup'

export interface QualitySafetyMesh {
  positions: Float32Array
  indices: Uint32Array
  deflectionMm: number
}

/** Independent STEP measurement at 1/40 of the operation tolerance. Concave
 * display facets can stand proud of the CAD surface and falsely report a gouge.
 * Keep the stock/coverage grid separate; neither changes the measured part.
 */
export async function stepQualitySafetyMesh(bytes: ArrayBuffer, toleranceMm: number,
  pose: { position: Vec3; rotation: Vec3 }, turn: SecondSideTurn | null = null,
  tessellator?: StepTessellator): Promise<QualitySafetyMesh> {
  if (!(toleranceMm > 0) || !Number.isFinite(toleranceMm)) throw new Error('Safety mesh needs a positive tolerance')
  const imported = await importStepToPartMesh(bytes, { camTolerance: toleranceMm / 10, tessellator })
  const deflectionMm = imported.effectiveDeflectionMm
  if (deflectionMm === undefined || !Number.isFinite(deflectionMm) || deflectionMm > toleranceMm / 40 + 1e-12) {
    throw new Error('STEP safety mesh exceeded its measurement deflection budget')
  }
  const source = partSourceAsSetupHoldsIt({ partMesh: imported.mesh, ...pose }, turn)
  return { ...worldBakedMesh(source.partMesh.positions, source.partMesh.indices, source),
    deflectionMm }
}

/** Browser capture: recover the CAD bytes and the same first/second-side pose
 * as production generation. STL and modeled inputs keep their supplied mesh.
 */
export async function captureStepSafetyMesh(geometry: ImportedGeometry, setup: Pick<Setup, 'flipOf'>,
  stock: { min: Vec3; max: Vec3 }, toleranceMm: number): Promise<QualitySafetyMesh | undefined> {
  if (geometry.format !== 'step') return undefined
  const bytes = await loadCachedStep(geometry.id)
  if (!bytes) throw new Error('STEP safety source missing')
  const turn = secondSideTurn(setup, stock)
  if (turn === 'no-block') throw new Error('STEP safety setup has no proven block')
  return stepQualitySafetyMesh(bytes, toleranceMm, geometry, turn)
}
