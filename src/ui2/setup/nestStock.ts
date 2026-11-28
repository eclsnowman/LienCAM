// Owner 2026-11-08: auto nest stock uses Auto Stock sizing, with every part resting on the plate.
import type { ImportedGeometry } from '../../types'
import { deriveAutoStockBounds, geometryWorldBounds } from '../../store/dispatchGeo'
import type { Nested3dPart } from '../../lib/project/nestParts3d'

/** Adapt the held parts to Auto Stock's bounds input. Packing owns XY; Auto Stock owns Z. */
export function nestAutoThickness(
  geometry: readonly ImportedGeometry[],
  partOf: (id: string) => Nested3dPart | null,
  topAllowance: number,
): number | null {
  const grounded = geometry.map(geo => {
    const part = partOf(geo.id)
    const bounds = part ? null : geometryWorldBounds(geo)
    const height = part?.outline.heightMm ?? (bounds ? bounds.max.z - bounds.min.z : 0)
    // A nest stands every copy on the same bottom face, regardless of its workspace elevation.
    // Use the held outline's height for turned 3D parts, not the unturned source box.
    return { id: geo.id, name: geo.name, filename: geo.filename, loaded: true, type: 'mesh', format: 'stl',
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: height },
        size: { x: 1, y: 1, z: height }, center: { x: 0.5, y: 0.5, z: height / 2 } },
    } as ImportedGeometry
  })
  const bounds = deriveAutoStockBounds(grounded, { mode: 'auto', autoOffsetXY: 0, autoOffsetZTop: topAllowance, autoOffsetZBottom: 0 })
  return bounds ? Math.max(0.001, bounds.max.z - bounds.min.z) : null
}
