import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import type { CutterSpec, PartMesh } from '../../cam3d/kernel/types'
import type { SamplePoint } from './metrics'

export interface ClearanceTwin {
  mesh: PartMesh
  cutter: CutterSpec
  shrinkMm: number
  samples: readonly SamplePoint[]
}

interface LinkClearanceSample {
  sampleIndex: number
  x: number
  y: number
  z: number
  clearanceMm: number
}

async function measureLinkClearances(twin: ClearanceTwin) {
  const { mesh, cutter, shrinkMm } = twin
  const diameter = cutter.diameter - 2 * shrinkMm
  if (!(diameter > 0) || (cutter.kind !== 'flat' && cutter.kind !== 'ball')) {
    throw new Error('Twin clearance requires a positive flat or ball drop cutter.')
  }
  const kernel = new BvhKernel()
  const meshHandle = kernel.uploadMesh(mesh)
  let cutterHandle: ReturnType<BvhKernel['makeCutter']> | undefined
  const locations = new Map<string, LinkClearanceSample>()
  let minimum: LinkClearanceSample | undefined
  let samplesOverPart = 0
  try {
    cutterHandle = kernel.makeCutter({ kind: cutter.kind, diameter })
    const seed = mesh.bounds.min[2] - 1e4
    // Same cutting/steep-sample policy and cutter shrink as surfaceMetrics.
    const samples = twin.samples.map((point, sampleIndex) => ({ ...point, sampleIndex }))
      .filter(point => !point.cutting && (!point.steep || point.endpoint))
    for (let start = 0; start < samples.length; start += 20_000) {
      const chunk = samples.slice(start, start + 20_000)
      const xy = new Float64Array(chunk.flatMap(point => [point.x, point.y]))
      const contact = await kernel.dropPath(meshHandle, cutterHandle, xy, seed)
      for (let i = 0; i < chunk.length; i++) {
        if (!Number.isFinite(contact[i])) throw new Error('Nonfinite twin clearance contact.')
        if (contact[i] <= seed) continue // no part under this sample, not zero clearance
        samplesOverPart++
        const point = chunk[i]
        const sample: LinkClearanceSample = {
          sampleIndex: point.sampleIndex, x: point.x, y: point.y, z: point.z, clearanceMm: point.z - contact[i],
        }
        if (!minimum || sample.clearanceMm < minimum.clearanceMm) minimum = sample
        // Compare the closest approach at the SAME XY on each actual path.
        // Z must not be in the key: lowering one twin's link must remain paired.
        // Exact positions avoid pairing different sides of a surface edge; no
        // nearest-neighbour radius or additional tolerance widens the band.
        const key = `${point.x},${point.y}`
        const previous = locations.get(key)
        if (!previous || sample.clearanceMm < previous.clearanceMm) locations.set(key, sample)
      }
    }
  } finally {
    if (cutterHandle !== undefined) kernel.releaseCutter(cutterHandle)
    kernel.releaseMesh(meshHandle)
  }
  return { locations, minimum, samplesOverPart }
}

/**
 * Independent path minima can belong to different links. Compare clearance
 * only at shared XY sample positions, using each twin's OWN emitted Z and
 * surface. Multiple visits use the local minimum, so an overhead rapid cannot
 * hide a lower link. Every sample, matched or not, still takes the absolute
 * nonpenetration floor check. This is part clearance; production linking owns
 * remaining-stock clearance and the ordinary gouge/stock assertions still run.
 */
export async function compareTwinLinkClearance(input: {
  mesh: ClearanceTwin
  step: ClearanceTwin
  bandMm: number
  safeMinimumMm: number
}) {
  const { mesh, step, bandMm, safeMinimumMm } = input
  if (mesh.cutter.kind !== step.cutter.kind || mesh.cutter.diameter !== step.cutter.diameter ||
      mesh.shrinkMm !== step.shrinkMm) throw new Error('Twin clearance requires the same cutter and shrink.')
  if (!(bandMm >= 0) || !Number.isFinite(bandMm) || !Number.isFinite(safeMinimumMm)) {
    throw new Error('Twin clearance requires a finite band and safe minimum.')
  }
  const meshClearance = await measureLinkClearances(mesh)
  const stepClearance = await measureLinkClearances(step)
  let pairedLocations = 0
  let meshBelowStepMm = 0
  let stepBelowMeshMm = 0
  let worstMeshLoss: { mesh: LinkClearanceSample; step: LinkClearanceSample } | undefined
  let worstStepLoss: typeof worstMeshLoss
  for (const [key, meshSample] of meshClearance.locations) {
    const stepSample = stepClearance.locations.get(key)
    if (!stepSample) continue
    pairedLocations++
    if (stepSample.clearanceMm - meshSample.clearanceMm > meshBelowStepMm) {
      meshBelowStepMm = stepSample.clearanceMm - meshSample.clearanceMm
      worstMeshLoss = { mesh: meshSample, step: stepSample }
    }
    if (meshSample.clearanceMm - stepSample.clearanceMm > stepBelowMeshMm) {
      stepBelowMeshMm = meshSample.clearanceMm - stepSample.clearanceMm
      worstStepLoss = { mesh: meshSample, step: stepSample }
    }
  }
  const failures: string[] = []
  if ((meshClearance.minimum || stepClearance.minimum) && pairedLocations === 0) failures.push('no matched link samples over both surfaces')
  if (meshBelowStepMm > bandMm) failures.push('mesh clearance loss exceeds band')
  if (stepBelowMeshMm > bandMm) failures.push('step clearance loss exceeds band')
  if (meshClearance.minimum && meshClearance.minimum.clearanceMm < safeMinimumMm) failures.push('mesh clearance below safe minimum')
  if (stepClearance.minimum && stepClearance.minimum.clearanceMm < safeMinimumMm) failures.push('step clearance below safe minimum')
  return {
    failures, pairedLocations,
    unmatchedMeshLocations: meshClearance.locations.size - pairedLocations,
    unmatchedStepLocations: stepClearance.locations.size - pairedLocations,
    meshSamplesOverPart: meshClearance.samplesOverPart, stepSamplesOverPart: stepClearance.samplesOverPart,
    meshBelowStepMm, stepBelowMeshMm, worstMeshLoss, worstStepLoss,
    minimumMesh: meshClearance.minimum, minimumStep: stepClearance.minimum, bandMm, safeMinimumMm,
  }
}
