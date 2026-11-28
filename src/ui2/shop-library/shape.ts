// UI M3 lane C1: what a Shop library entry looks like, read from its own file: each component's
// STL decoded, recentred the way the viewport draws an STL, and placed in the definition frame
// the way the one resolver places it (joint pose, then the component's own pose). The window
// draws the top and front views from this and reads the size off it.
import type { WorkholdingFile } from '../../lib/workholding/reuse'
import { multiplyMat4, poseToMat4, transformPositions, translationMat4 } from '../../lib/workholding/pose'
import { resolveJointValue } from '../../lib/workholding/resolveWorkholding'
import { recentredForDisplay } from '../../lib/workholding/shapes'
import type { Vec3 } from '../../types'
import type { MachineKitItem } from '../../types/machineKit'
import type { ShopItem } from './library'

export interface ItemPiece {
  readonly componentId: string
  /** On a joint (a vise's moving jaw). */
  readonly moving: boolean
  /** Triangles, three xyz corners each, in the definition frame (mm). */
  readonly positions: Float32Array
}

export interface ItemBox { readonly min: Vec3; readonly max: Vec3 }

/** A binary STL's triangle corners (normals dropped); null when the bytes are not one. */
export function decodeBinaryStl(base64: string): Float32Array | null {
  let bytes: Uint8Array
  try {
    const raw = atob(base64)
    bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  } catch {
    return null
  }
  if (bytes.length < 84) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint32(80, true)
  if (count === 0 || 84 + count * 50 > bytes.length) return null
  const out = new Float32Array(count * 9)
  for (let t = 0; t < count; t++) {
    const at = 84 + t * 50 + 12
    for (let k = 0; k < 9; k++) out[t * 9 + k] = view.getFloat32(at + k * 4, true)
  }
  return out
}

const sequence = (n: number) => Uint32Array.from({ length: n }, (_, i) => i)

/** Every component of the entry as drawn at `jointValuesMm` (absent: where the file has it, else
 *  closed). A component whose shape cannot be read is left out. */
export function itemPieces(file: WorkholdingFile, jointValuesMm?: Readonly<Record<string, number>>): ItemPiece[] {
  const joints = jointValuesMm ?? file.placedAt?.jointValuesMm ?? {}
  const pieces: ItemPiece[] = []
  for (const component of file.definition.components) {
    const shape = file.shapes[component.geometryId]
    const raw = shape ? decodeBinaryStl(shape.stl) : null
    if (!raw) continue
    const shown = recentredForDisplay(raw, sequence(raw.length / 3)).positions
    let placed = poseToMat4(component.localPose)
    if (component.joint) {
      const joint = resolveJointValue(component.joint, joints[component.id])
      if (joint.axis) {
        const a = joint.axis
        placed = multiplyMat4(translationMat4({ x: a.x * joint.valueMm, y: a.y * joint.valueMm, z: a.z * joint.valueMm }), placed)
      }
    }
    pieces.push({ componentId: component.id, moving: component.joint !== undefined, positions: transformPositions(placed, shown) })
  }
  return pieces
}

/** The box around every piece; null when there is none. */
export function itemBox(pieces: readonly ItemPiece[]): ItemBox | null {
  const lo = { x: Infinity, y: Infinity, z: Infinity }
  const hi = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const p of pieces) {
    for (let i = 0; i + 2 < p.positions.length; i += 3) {
      lo.x = Math.min(lo.x, p.positions[i]); hi.x = Math.max(hi.x, p.positions[i])
      lo.y = Math.min(lo.y, p.positions[i + 1]); hi.y = Math.max(hi.y, p.positions[i + 1])
      lo.z = Math.min(lo.z, p.positions[i + 2]); hi.z = Math.max(hi.z, p.positions[i + 2])
    }
  }
  return Number.isFinite(lo.x) ? { min: lo, max: hi } : null
}

/** The travel of the entry's first joint (a vise's opening range), mm; null without one. */
export function jointTravel(file: WorkholdingFile): { componentId: string; min: number; max: number } | null {
  const c = file.definition.components.find(k => k.joint)
  if (!c?.joint) return null
  return { componentId: c.id, min: Math.min(c.joint.minMm, c.joint.maxMm), max: Math.max(c.joint.minMm, c.joint.maxMm) }
}

/** The kit item's footprint on the table: its library entry's box from above, turned and moved
 *  by the item's pose (a corner list, table mm). Null when the entry is not in the library. */
export function kitFootprint(item: MachineKitItem, shop: ShopItem | undefined): [number, number][] | null {
  const box = shop ? itemBox(itemPieces(shop.file, item.jointValuesMm)) : null
  if (!box) return null
  const a = (item.pose.rotation.z * Math.PI) / 180
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  const { x, y } = item.pose.position
  return ([[box.min.x, box.min.y], [box.max.x, box.min.y], [box.max.x, box.max.y], [box.min.x, box.max.y]] as const)
    .map(([px, py]): [number, number] => [x + px * cos - py * sin, y + px * sin + py * cos])
}
