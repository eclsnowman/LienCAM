// SPDX-License-Identifier: MIT OR Apache-2.0
// WO MODEL-WORKSPACE-STL-EXPORT: pure multi-body STL composition.
//
// The Model-workspace Document-rail STL export composes one binary STL from
// every effectively-visible workbench body. The page (SolidsWorkbenchPage) owns
// the live kernel: it resolves feature ids -> BodyHandles and re-tessellates
// each handle through the geometry client at DISPLAY_TESS_QUALITY. This module
// owns the rest -- and ONLY the rest -- so the merge/rebase/refusal/encode
// behavior is unit-testable without mounting the 10k-line page.
//
// Contract (verbatim from the work order):
//  - Rebase every later body's indices by the accumulated prior vertex count
//    (positions.length / 3). Two or more visible independent bodies must export
//    into the SAME valid STL.
//  - Do not scale, flip axes, flip winding, or flip normals. Coordinates are
//    millimeters in kernel/model space; the writer (exportBinaryStl) derives
//    facet normals from winding.
//  - Refuse empty input, zero triangles, non-finite positions, indices outside
//    the body's vertex range, and incomplete triangles (index count not
//    divisible by 3) with a NAMED error -- never silently export a subset.
//  - Fresh tessellation buffers only: the caller re-tessellates per body, so
//    the arrays handed here are never the live GeometryCache's retained ones.
//    This module copies every body's positions/indices into freshly allocated
//    merged arrays, so the input buffers are never mutated.
//
// WO-3351: export quality. Standard is the display tessellation (byte-identical
// to the file exported before this order). Fine / Finest tighten the chord
// tolerance RELATIVE to body size with a 1 micron floor. Adapted from SolidCraft
// (upstream pin 29acaf8642e987f02679ead4c3bde7f57e4cb514, v0.23.0 #4773,
// MIT OR Apache-2.0): its export chord fractions fine 5e-5 / finest 1e-5 of the
// body size and its 1 micron floor are used here unchanged.

import { textFor } from '../../i18n'
const workbenchText = textFor('sketch-and-model-workbench')
import { exportBinaryStl } from '../../mesh/stl'
import { meshFromTessBuffers, type TessellatedBrepBuffers } from '../../mesh/crossDomainBoolean'
import type { MeshBuffers } from '../../mesh/types'
import type { BodyHandle, ElementMapDelta, TessBuffers, TessQuality } from '../../geom/geom-service'
import { DISPLAY_TESS_QUALITY } from '../../viewport3d/tessQuality'

/** WO-3351: the operator's export quality. 'standard' is today's file. */
export type MeshExportQuality = 'standard' | 'fine' | 'finest'
export const MESH_EXPORT_QUALITIES: readonly MeshExportQuality[] = ['standard', 'fine', 'finest']

/** Chord tolerance as a fraction of the body's bounding-box diagonal. */
const EXPORT_CHORD_FRACTION: Record<Exclude<MeshExportQuality, 'standard'>, number> = { fine: 5e-5, finest: 1e-5 }
/** Angular limit per tier. On a small hole the display tier's 0.35 rad, not
 *  its chord, sets the side count (measured 2026-11-01, 3 mm hole in the
 *  200 mm WO-3351 plate: chord 0.0112 mm at 0.35 rad gave 37 rim vertices to
 *  Standard's 36; at 0.2 rad 63; at 0.1 rad 126), so Fine/Finest tighten it
 *  too, or Fine would not be visibly finer. */
const EXPORT_ANGULAR_DEFLECTION: Record<Exclude<MeshExportQuality, 'standard'>, number> = { fine: 0.2, finest: 0.1 }
/** Absolute chord floor: 1 micron. */
export const EXPORT_CHORD_FLOOR_MM = 0.001

/** The tessellation quality one body exports at. Standard is the display tier
 *  itself (same object, so the same file). Fine/Finest are size-relative with
 *  the 1 micron floor, and never coarser than Standard: on a body big enough
 *  that the relative chord would exceed the display chord, the display chord
 *  is kept, so a finer choice never yields a coarser file. The angular limit
 *  tightens with the tier (EXPORT_ANGULAR_DEFLECTION). */
export function exportTessQuality(quality: MeshExportQuality, bboxDiagonal: number): TessQuality {
  if (quality === 'standard') return DISPLAY_TESS_QUALITY
  const relative = Number.isFinite(bboxDiagonal) && bboxDiagonal > 0 ? bboxDiagonal * EXPORT_CHORD_FRACTION[quality] : 0
  const deflection = Math.min(DISPLAY_TESS_QUALITY.deflection, Math.max(EXPORT_CHORD_FLOOR_MM, relative))
  return { deflection, angularDeflection: EXPORT_ANGULAR_DEFLECTION[quality] }
}

/** The geometry-client surface the export tessellation needs. */
export interface ExportTessClient {
  tessellate(h: BodyHandle, q: TessQuality): Promise<TessBuffers>
  bboxDiagonal(h: BodyHandle): Promise<number>
  serializeBody(h: BodyHandle): Promise<ArrayBuffer>
  restoreBody(bytes: ArrayBuffer, map: ElementMapDelta): Promise<BodyHandle>
  dispose(h: BodyHandle): Promise<void>
}

/** Fresh tessellation of each body at the chosen export quality, paired with
 *  its feature id. Standard makes exactly the call the export made before
 *  WO-3351 (no size query, the live handle).
 *
 *  Fine/Finest mesh a throwaway copy (serialize -> restore -> dispose), never
 *  the live handle: the kernel keeps the finest triangulation a shape has been
 *  meshed at, and a later display-quality tessellate of that shape returns it
 *  (measured 2026-11-01 on the WO-3351 plate: display bytes after a 0.002 mm
 *  mesh equalled the 0.002 mm bytes). Meshing the live body would leave the
 *  Model view and every later Standard export at the export quality. */
export async function tessellateBodiesForExport(
  client: ExportTessClient,
  bodies: { featureId: string; handle: BodyHandle }[],
  quality: MeshExportQuality = 'standard',
): Promise<StlBodyInput[]> {
  const inputs: StlBodyInput[] = []
  for (const { featureId, handle } of bodies) {
    if (quality === 'standard') {
      inputs.push({ featureId, tess: await client.tessellate(handle, DISPLAY_TESS_QUALITY) })
      continue
    }
    const q = exportTessQuality(quality, await client.bboxDiagonal(handle))
    const copy = await client.restoreBody(await client.serializeBody(handle), { featureId, modified: {}, generated: [], deleted: [] })
    try {
      inputs.push({ featureId, tess: await client.tessellate(copy, q) })
    } finally {
      await client.dispose(copy)
    }
  }
  return inputs
}

/** Triangle count and binary-STL byte size an export at `quality` will write,
 *  so the operator sees the size before saving. 3MF is XML and larger; the
 *  triangle count is the format-neutral figure. */
export function exportSizeOf(inputs: StlBodyInput[]): { triangleCount: number; stlBytes: number } {
  let triangleCount = 0
  for (const { tess } of inputs) triangleCount += Math.floor(tess.index.length / 3)
  return { triangleCount, stlBytes: 84 + 50 * triangleCount }
}

/** One effectively-visible body's fresh tessellation, paired with its feature
 *  id so refusal errors name the offending body. `tess` is the
 *  field-compatible { position, index } shape GeomClient.tessellate returns;
 *  meshFromTessBuffers adapts it to a plain MeshBuffers. */
export interface StlBodyInput {
  featureId: string
  tess: TessellatedBrepBuffers
}

/** Named refusal for one body's malformed tessellation. */
function validateBodyTess(featureId: string, tess: TessellatedBrepBuffers): void {
  if (tess.position.length % 3 !== 0) {
    throw new Error(workbenchText('modelStlExport.stlExportBodyPositionCountIsNotAMultiple', { featureId: String(featureId) }))
  }
  if (tess.index.length % 3 !== 0) {
    throw new Error(workbenchText('modelStlExport.stlExportBodyHasAnIncompleteTriangleIndexCount', { featureId: String(featureId) }))
  }
  const vertexCount = tess.position.length / 3
  for (let i = 0; i < tess.position.length; i++) {
    if (!Number.isFinite(tess.position[i])) {
      throw new Error(workbenchText('modelStlExport.stlExportBodyHasANonFinitePositionCoordinate', { featureId: String(featureId) }))
    }
  }
  for (let i = 0; i < tess.index.length; i++) {
    const idx = tess.index[i]
    if (idx < 0 || idx >= vertexCount) {
      throw new Error(workbenchText('modelStlExport.stlExportBodyHasAnIndexOutOfVertex', { featureId: String(featureId), idx: String(idx), vertexCount: String(vertexCount) }))
    }
  }
}

/** Merge per-body tessellations into one MeshBuffers, rebasing each later
 *  body's indices by the accumulated prior vertex count. Validates every
 *  body's buffers and refuses empty input / zero total triangles by name.
 *  Inputs are never mutated; the merged positions/indices are fresh arrays. */
export function mergeTessellatedBodies(inputs: StlBodyInput[]): MeshBuffers {
  if (inputs.length === 0) throw new Error(workbenchText('modelStlExport.stlExportNoBodyToExport'))
  const meshes: MeshBuffers[] = []
  let totalVertices = 0
  let totalTriangles = 0
  for (const { featureId, tess } of inputs) {
    validateBodyTess(featureId, tess)
    const mesh = meshFromTessBuffers(tess)
    meshes.push(mesh)
    totalVertices += mesh.positions.length / 3
    totalTriangles += mesh.indices.length / 3
  }
  if (totalTriangles === 0) throw new Error(workbenchText('modelStlExport.stlExportZeroTriangles'))

  const positions = new Float32Array(totalVertices * 3)
  const indices = new Uint32Array(totalTriangles * 3)
  let vertexBase = 0
  let triangleBase = 0
  for (const mesh of meshes) {
    positions.set(mesh.positions, vertexBase * 3)
    const base = vertexBase
    for (let i = 0; i < mesh.indices.length; i++) {
      indices[triangleBase + i] = base + mesh.indices[i]
    }
    triangleBase += mesh.indices.length
    vertexBase += mesh.positions.length / 3
  }
  return { positions, indices }
}

/** Validate + merge + encode in one step. Returns the deterministic binary
 *  STL bytes and the total facet count. The writer (exportBinaryStl) derives
 *  facet normals from winding, so no normals are passed or synthesized here. */
export function composeWorkbenchStl(inputs: StlBodyInput[]): { bytes: ArrayBuffer; triangleCount: number } {
  const mesh = mergeTessellatedBodies(inputs)
  return exportBinaryStl(mesh)
}
