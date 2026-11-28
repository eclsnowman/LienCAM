// In-view handles (B1): the quick preview a dragged extrude shows. The picked regions are built
// once, as a unit-deep prism in the sketch plane's frame, when the drag starts; every frame after
// that only scales it along the plane's normal. No kernel, no worker, no new geometry per frame:
// the real preview catches up when it lands.
import * as THREE from 'three'
import type { PrismProxy } from './handleSpec'

export interface PrismProxyObject {
  readonly object: THREE.Object3D
  /** Show the prism from `start` to `end` along the plane's normal (world mm, signed). */
  setSpan(start: number, end: number): void
  dispose(): void
}

export function buildPrismProxy(proxy: PrismProxy, color: THREE.ColorRepresentation): PrismProxyObject | null {
  const shapes: THREE.Shape[] = []
  for (const region of proxy.regions) {
    const outer = region[0]
    if (outer === undefined || outer.length < 3) continue
    const shape = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)))
    for (const hole of region.slice(1)) {
      if (hole.length >= 3) shape.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))))
    }
    shapes.push(shape)
  }
  if (shapes.length === 0) return null
  const geometry = new THREE.ExtrudeGeometry(shapes, { depth: 1, bevelEnabled: false, curveSegments: 1 })
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })
  const edgesGeometry = new THREE.EdgesGeometry(geometry, 20)
  const edgeMaterial = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 })
  const mesh = new THREE.Mesh(geometry, material)
  const edges = new THREE.LineSegments(edgesGeometry, edgeMaterial)
  const inner = new THREE.Group()
  inner.add(mesh, edges)
  const frame = new THREE.Group()
  const n = new THREE.Vector3(...proxy.plane.normal).normalize()
  const x = new THREE.Vector3(...proxy.plane.xDir).normalize()
  const y = new THREE.Vector3().crossVectors(n, x)
  frame.matrixAutoUpdate = false
  frame.matrix.makeBasis(x, y, n).setPosition(new THREE.Vector3(...proxy.plane.origin))
  frame.add(inner)
  frame.name = 'inview-prism-proxy'
  frame.renderOrder = 10
  frame.updateMatrixWorld(true)
  return {
    object: frame,
    setSpan(start, end) {
      const depth = end - start
      inner.position.z = start
      // a zero-deep prism is still drawn as the flat region
      inner.scale.z = Math.abs(depth) < 1e-6 ? 1e-6 : depth
      inner.updateMatrix()
      frame.updateMatrixWorld(true)
    },
    dispose() {
      geometry.dispose()
      edgesGeometry.dispose()
      material.dispose()
      edgeMaterial.dispose()
    },
  }
}
