import type { ImportedGeometry, ModelBodyDisplay, ModelItemPlacementRecord, Vec3 } from '../../types'
import type { PartMesh } from '../kernel/types'
import { sanitizeTriangleMesh } from '../input/sanitize'
import { isModelOriginGeometry, resolveOwningModelItemId } from '../../lib/cam/modelOrigin'
import { resolveModelReferenceFrame } from '../../lib/cam/modelReferenceFrame'
import { turnWorldPointForSecondSide, type SecondSideTurn } from '../../lib/cam/flipSetup'
import type { DocumentConfiguration } from '../../doc/configuration'

export class Adaptive3dPartSourceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'Adaptive3dPartSourceError'
  }
}

export interface ResolvedAdaptive3dPartSource {
  partMesh: PartMesh
  position: Vec3
  rotation: Vec3
}

function recenterStlForDisplay(mesh: PartMesh): PartMesh {
  const cx = (mesh.bounds.min[0] + mesh.bounds.max[0]) / 2
  const cy = (mesh.bounds.min[1] + mesh.bounds.max[1]) / 2
  const zBase = mesh.bounds.min[2]
  const positions = new Float32Array(mesh.positions.length)
  for (let i = 0; i < mesh.positions.length; i += 3) {
    positions[i] = mesh.positions[i] - cx
    positions[i + 1] = mesh.positions[i + 1] - cy
    positions[i + 2] = mesh.positions[i + 2] - zBase
  }
  return {
    ...mesh,
    positions,
    bounds: {
      min: [mesh.bounds.min[0] - cx, mesh.bounds.min[1] - cy, 0],
      max: [mesh.bounds.max[0] - cx, mesh.bounds.max[1] - cy, mesh.bounds.max[2] - zBase],
    },
  }
}

type ModelMeshArrays = Pick<ModelBodyDisplay, 'positions' | 'indices' | 'triFace'>

function modeledPartMesh(
  geo: ImportedGeometry,
  operationLabel: string,
  display: ModelMeshArrays | undefined = geo.modelBody?.display,
): PartMesh {
  if (!display || display.positions.length === 0 || display.indices.length === 0) {
    throw new Adaptive3dPartSourceError(
      `Modeled solid "${geo.name}" has no tessellated geometry. Open the Model workspace ` +
        `once so the body can regenerate, then retry ${operationLabel}.`,
    )
  }
  if (display.positions.length % 3 !== 0 || display.indices.length % 3 !== 0) {
    throw new Adaptive3dPartSourceError(
      `Modeled solid "${geo.name}" has malformed tessellation arrays; re-sync the body in ` +
        `the Model workspace before computing ${operationLabel}.`,
    )
  }

  const sanitized = sanitizedDisplay(display)
  if (!sanitized.ok) {
    const reason = sanitized.reason
    throw new Adaptive3dPartSourceError(
      `Modeled solid "${geo.name}" has invalid tessellation (${reason}). ` +
        `Re-sync the body before computing ${operationLabel}.`,
    )
  }
  const clean = sanitized.clean
  if (clean.droppedDegenerateTriangles > 0) {
    console.warn(
      `[${operationLabel}] Modeled solid "${geo.name}": dropped ` +
        `${clean.droppedDegenerateTriangles} degenerate triangle` +
        `${clean.droppedDegenerateTriangles === 1 ? '' : 's'} before machining.`,
    )
  }
  if (!clean.watertight && !clean.watertightBeforeRepair) {
    throw new Adaptive3dPartSourceError(
      `Modeled solid "${geo.name}" is still not a closed, watertight solid after dropping ` +
        `${clean.droppedDegenerateTriangles} degenerate triangle` +
        `${clean.droppedDegenerateTriangles === 1 ? '' : 's'}: ` +
        `${clean.boundaryEdges} open edge${clean.boundaryEdges === 1 ? '' : 's'} and ` +
        `${clean.oversharedEdges} edge${clean.oversharedEdges === 1 ? '' : 's'} shared by more than ` +
        `two triangles were found after repair. Repair or regenerate the body before computing ${operationLabel}.`,
    )
  }

  // Fresh arrays per call: callers may transfer them to a worker, which would
  // detach the cached copy.
  return {
    positions: clean.positions.slice(),
    indices: clean.indices.slice(),
    bounds: { min: [...clean.bounds.min] as [number, number, number], max: [...clean.bounds.max] as [number, number, number] },
    ...(clean.faceIds ? { faceIds: clean.faceIds.slice() } : {}),
    source: 'model',
  }
}

type SanitizedDisplay =
  | { readonly ok: true; readonly clean: ReturnType<typeof sanitizeTriangleMesh> }
  | { readonly ok: false; readonly reason: string }

// P1-FREEZE: the height-plan preview re-reads the part on every project change,
// and sanitizing a modeled body (edge map over every triangle) took ~200 ms on
// the main thread each time. The sanitized mesh is cached per display payload.
// As WO-3126 requires, identity only selects the entry: the arrays it was built
// from are kept and compared element by element on every use, so an in-place
// edit is prepared again. Comparing is far cheaper than sanitizing.
interface SanitizedDisplayEntry {
  readonly positions: readonly number[]
  readonly indices: readonly number[]
  readonly triFace: readonly number[] | undefined
  readonly result: SanitizedDisplay
}
const sanitizedDisplays = new WeakMap<ModelMeshArrays, SanitizedDisplayEntry>()

function sameNumbers(live: readonly number[] | undefined, copy: readonly number[] | undefined): boolean {
  if (live === undefined || copy === undefined) return live === copy
  if (live.length !== copy.length) return false
  for (let index = 0; index < live.length; index++) if (!Object.is(live[index], copy[index])) return false
  return true
}

function sanitizedDisplay(display: ModelMeshArrays): SanitizedDisplay {
  const cached = sanitizedDisplays.get(display)
  if (cached && sameNumbers(display.positions, cached.positions) && sameNumbers(display.indices, cached.indices)
    && sameNumbers(display.triFace, cached.triFace)) return cached.result
  const positions = Float32Array.from(display.positions)
  const indices = Uint32Array.from(display.indices)
  const faceIds = display.triFace?.length === indices.length / 3
    ? Uint32Array.from(display.triFace)
    : undefined
  let result: SanitizedDisplay
  try {
    result = { ok: true, clean: sanitizeTriangleMesh(positions, indices, faceIds) }
  } catch (err) {
    result = { ok: false, reason: err instanceof Error ? err.message : String(err) }
  }
  sanitizedDisplays.set(display, {
    positions: [...display.positions], indices: [...display.indices],
    triFace: display.triFace ? [...display.triFace] : undefined, result,
  })
  return result
}

/** P1-97 / spec P3, P12: convex display chords can cut inside the actual
 * model. Finishing acquires the B-rep at the same tolerance/4 policy as STEP,
 * before the existing source adapter applies placement and second-side pose.
 * The saved display and the operation's tolerance are never changed. */
export async function acquireModeledPartMesh(
  geo: ImportedGeometry,
  camTolerance: number,
  operationLabel: string,
  configuration?: DocumentConfiguration,
): Promise<PartMesh> {
  const deflection = camTolerance / 4
  if (!Number.isFinite(deflection) || deflection <= 0) {
    throw new Adaptive3dPartSourceError(`${operationLabel} needs a positive finite machining tolerance.`)
  }
  const bodyId = geo.modelBody?.ref.bodyId
  const itemId = resolveOwningModelItemId(geo)
  if (!bodyId || !itemId) {
    throw new Adaptive3dPartSourceError(`Modeled solid "${geo.name}" has no body identity for ${operationLabel}.`)
  }
  const { tessellateModelBodyHeadless } = await import('../../lib/cam/modelBodyHoleRecognition')
  const tess = await tessellateModelBodyHeadless(bodyId, itemId, { deflection, angularDeflection: 0.35 }, configuration)
  // Face scopes use the saved display's face numbers. Join by stable identity
  // so a different tessellation order cannot silently target another face.
  const faceNumbers = new Map(geo.modelBody?.display?.faceIds?.map((id, index) => [id, index]))
  let nextFace = faceNumbers.size
  const faceMap = tess.faceIds.map(id => {
    let face = faceNumbers.get(id)
    if (face === undefined) { face = nextFace++; faceNumbers.set(id, face) }
    return face
  })
  return modeledPartMesh(geo, operationLabel, {
    positions: Array.from(tess.position), indices: Array.from(tess.index),
    triFace: Array.from(tess.triFace, face => faceMap[face]),
  })
}

/**
 * Normalize every 3D solid source into the one PartMesh + pose shape consumed
 * by stock, height, preview, and worker code. Imported files keep the existing
 * byte-cache/tessellation path; callers pass that acquired mesh here.
 *
 * WO-1954: Parallel 3D reads a modeled body through this same adapter, so
 * `operationLabel` names the operation in every refusal (default Adaptive 3D).
 */
export function resolveAdaptive3dPartSource(
  geo: ImportedGeometry,
  placementRecords: readonly ModelItemPlacementRecord[],
  importedMesh?: PartMesh,
  operationLabel = 'Adaptive 3D',
): ResolvedAdaptive3dPartSource {
  if (geo.format === 'stl' || geo.format === 'step') {
    if (!importedMesh) {
      throw new Adaptive3dPartSourceError(
        `Imported ${geo.format.toUpperCase()} solid "${geo.name}" has no acquired mesh. ` +
          `Re-import the part before computing ${operationLabel}.`,
      )
    }
    return {
      partMesh: geo.format === 'stl' ? recenterStlForDisplay(importedMesh) : importedMesh,
      position: geo.position,
      rotation: geo.rotation,
    }
  }

  if (isModelOriginGeometry(geo)) {
    const bodyId = geo.modelBody?.ref.bodyId
    if (!bodyId) {
      throw new Adaptive3dPartSourceError(
        `Modeled solid "${geo.name}" has no body identity. Re-sync it in the Model ` +
        `workspace before computing ${operationLabel}.`,
      )
    }
    // Validate the actual machining solid before resolving its pose. A row
    // missing both display and placement should tell the user to regenerate
    // the missing geometry first, not obscure that root defect behind the
    // secondary placement refusal.
    const partMesh = importedMesh ?? modeledPartMesh(geo, operationLabel)
    const itemId = resolveOwningModelItemId(geo)!
    let frame: { position: Vec3; rotation: Vec3 }
    try {
      frame = resolveModelReferenceFrame(placementRecords, itemId, bodyId)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new Adaptive3dPartSourceError(
        `Modeled solid "${geo.name}" could not resolve its world placement (${reason}). ` +
          `Re-sync it in the Model workspace before computing ${operationLabel}.`,
      )
    }
    return { partMesh, position: frame.position, rotation: frame.rotation }
  }

  throw new Adaptive3dPartSourceError(
    `${operationLabel} needs an STL, STEP, or LienCAM modeled solid, but "${geo.name}" is ${geo.format}.`,
  )
}

/**
 * WO-3196: the part as a second side holds it. Every 3D strategy machines the
 * mesh it is handed from the top down, so a flipped setup must hand it the part
 * turned over, or it re-cuts the first side's top. The pose is kept (moves are
 * still world-placed by `position` + rotation about Z); only the display-local
 * vertices change, so that the placed mesh lands where the turned part sits in
 * the same block. A half turn keeps triangle winding and face ids as they are.
 * No turn (a first side) returns the source untouched.
 */
export function partSourceAsSetupHoldsIt(
  source: ResolvedAdaptive3dPartSource,
  turn: SecondSideTurn | null,
): ResolvedAdaptive3dPartSource {
  if (!turn) return source
  const { partMesh, position } = source
  const rad = (source.rotation.z * Math.PI) / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  const from = partMesh.positions
  const positions = new Float32Array(from.length)
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < from.length; i += 3) {
    const world = turnWorldPointForSecondSide({
      x: from[i] * c - from[i + 1] * s + position.x,
      y: from[i] * s + from[i + 1] * c + position.y,
      z: from[i + 2] + position.z,
    }, turn)
    const dx = world.x - position.x
    const dy = world.y - position.y
    positions[i] = dx * c + dy * s
    positions[i + 1] = -dx * s + dy * c
    positions[i + 2] = world.z - position.z
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[i + axis]
      if (value < min[axis]) min[axis] = value
      if (value > max[axis]) max[axis] = value
    }
  }
  return {
    ...source,
    partMesh: { ...partMesh, positions, indices: partMesh.indices.slice(), bounds: { min, max } },
  }
}
