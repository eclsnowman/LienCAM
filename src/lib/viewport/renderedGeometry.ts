import * as THREE from 'three'

const privateNormals = new WeakMap<THREE.BufferGeometry, THREE.BufferAttribute | THREE.InterleavedBufferAttribute>()

/** Private display normals: a faceted STL bore reads round, while its rim
 * stays sharp. Keep the original vertex/index order and share live paint/AO
 * attributes, so picking, face colours and the saved mesh stay authoritative. */
export function createRenderedGeometry(source: THREE.BufferGeometry) {
  const geometry = new THREE.BufferGeometry()
  for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute)
  geometry.setIndex(source.index)
  geometry.groups = source.groups.map(group => ({ ...group }))
  geometry.drawRange = { ...source.drawRange }
  geometry.boundingBox = source.boundingBox?.clone() ?? null
  geometry.boundingSphere = source.boundingSphere?.clone() ?? null
  geometry.userData.renderedNormals = true
  if (source.userData.renderedNormals) return geometry
  const position = source.getAttribute('position'), normal = source.getAttribute('normal')
  if (!normal) {
    geometry.computeVertexNormals()
    privateNormals.set(geometry, geometry.getAttribute('normal'))
    return geometry
  }
  const at = new Map<string, THREE.Vector3[]>()
  const keys: string[] = []
  const n = new THREE.Vector3()
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map(v => Math.round(v * 1e5)).join(',')
    keys.push(key)
    n.fromBufferAttribute(normal, i).normalize()
    const neighbours = at.get(key) ?? []
    // Count a face direction once, independent of how it was triangulated.
    if (!neighbours.some(other => other.dot(n) > 1 - 1e-7)) neighbours.push(n.clone())
    at.set(key, neighbours)
  }
  const normals = new Float32Array(position.count * 3), sum = new THREE.Vector3()
  const crease = Math.cos(THREE.MathUtils.degToRad(30))
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i).normalize(); sum.set(0, 0, 0)
    for (const other of at.get(keys[i])!) if (n.dot(other) > crease) sum.add(other)
    sum.normalize().toArray(normals, i * 3)
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  privateNormals.set(geometry, geometry.getAttribute('normal'))
  return geometry
}

/** Three.js deletes every attached GPU buffer on dispose. Detach borrowed
 * buffers first so the source geometry's existing VAOs remain valid. */
export function disposeRenderedGeometry(geometry: THREE.BufferGeometry) {
  const normal = privateNormals.get(geometry)
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== 'normal' || geometry.getAttribute(name) !== normal) geometry.deleteAttribute(name)
  }
  geometry.setIndex(null)
  geometry.dispose()
}
