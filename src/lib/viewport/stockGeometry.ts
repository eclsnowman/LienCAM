import * as THREE from 'three'
import type { StockShape } from '../../types'

/** Centered geometry, matching the stock group's existing min-corner placement. */
export function stockGeometry(width: number, height: number, depth: number, shape?: StockShape): THREE.BufferGeometry {
  if (!shape) return new THREE.BoxGeometry(width, height, depth)
  if (shape.kind === 'mesh') {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(shape.positions, 3))
    geo.setIndex(shape.indices)
    geo.translate(-width / 2, -height / 2, -depth / 2)
    geo.computeVertexNormals()
    return geo
  }
  const radius = Math.min(width, height) / 2
  const inner = (shape.innerDiameter ?? 0) / 2
  if (inner <= 0) {
    const geo = new THREE.CylinderGeometry(radius, radius, depth, 96)
    geo.rotateX(Math.PI / 2)
    return geo
  }
  const ring = new THREE.Shape()
  ring.absarc(0, 0, radius, 0, Math.PI * 2, false)
  const hole = new THREE.Path()
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true)
  ring.holes.push(hole)
  const geo = new THREE.ExtrudeGeometry(ring, { depth, bevelEnabled: false, curveSegments: 48 })
  geo.translate(0, 0, -depth / 2)
  return geo
}
