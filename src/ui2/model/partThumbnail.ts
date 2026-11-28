import { installContextRecovery } from '../../lib/viewport/contextRecovery'
// Design home: a 3D part's card picture, a small shaded view of the part from the corner, drawn
// from the mesh the project already holds (a modelled body's saved display mesh, a STEP file's
// cached display, an STL file's cached bytes). One shared off-screen renderer draws each picture
// once; pictures are kept in memory by part and body version. No mesh, or no WebGL: null, and the
// card keeps its outline.
import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { loadCachedSTL } from '../../lib/stlCache'
import { loadCachedStepDisplay } from '../../lib/stepCache'
import { importStl } from '../../mesh/stl'
import type { ImportedGeometry } from '../../types'
import type { LibraryPart } from './partsLibraryModel'

interface Triangles { readonly positions: ArrayLike<number>; readonly indices?: ArrayLike<number> }

const W = 300
const H = 144
const BODY = 0x8fb3e8
const EDGE = 0x1b2a40

async function trianglesOf(g: ImportedGeometry): Promise<Triangles | null> {
  const shown = g.modelBody?.display
  if (shown !== undefined && shown.positions.length > 0) return { positions: shown.positions, indices: shown.indices }
  try {
    if (g.format === 'step' || g.format === 'iges') {
      const step = await loadCachedStepDisplay(g.id)
      if (step !== null) return { positions: step.payload.mesh.positions, indices: step.payload.mesh.indices }
    }
    if (g.format === 'stl') {
      const bytes = await loadCachedSTL(g.id)
      if (bytes !== null) {
        const { mesh } = importStl(bytes)
        return { positions: mesh.positions, indices: mesh.indices }
      }
    }
  } catch { /* no cached mesh: the card keeps its outline */ }
  return null
}

/** The part's body rows (what its 3D picture is drawn from). */
export function bodyRowsOfPart(geometry: readonly ImportedGeometry[], p: LibraryPart): ImportedGeometry[] {
  const rows = new Set(p.geometryIds)
  return geometry.filter(g => g.format !== 'dxf' && g.format !== 'svg' && g.format !== 'sketch'
    && (rows.has(g.id) || (p.kind === 'model-item' && g.modelItemId === p.id && g.configurationId === undefined)))
}

/** The memory key of a part's picture: a body that is re-made gets a new picture. */
export function thumbnailKey(p: LibraryPart, rows: readonly ImportedGeometry[]): string {
  return `${p.id}|${rows.map(g => `${g.id}:${g.modelBody?.ref?.version ?? 0}:${g.modelBody?.display === undefined ? 0 : 1}`).join(',')}`
}

let renderer: THREE.WebGLRenderer | null | undefined
let recovery: ReturnType<typeof installContextRecovery> | undefined

function sharedRenderer(): THREE.WebGLRenderer | null {
  if (renderer !== undefined) return renderer
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    renderer.setSize(W, H, false)
    recovery = installContextRecovery(renderer.domElement, () => {})
  } catch { renderer = null }
  return renderer
}

function draw(meshes: readonly Triangles[]): string | null {
  const r = sharedRenderer()
  if (r === null) return null
  const scene = new THREE.Scene()
  const group = new THREE.Group()
  const owned: { dispose(): void }[] = []
  for (const m of meshes) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(Array.from(m.positions), 3))
    if (m.indices !== undefined && m.indices.length > 0) geo.setIndex(Array.from(m.indices))
    geo.computeVertexNormals()
    const edges = new THREE.EdgesGeometry(geo, 30)
    const body = new THREE.MeshStandardMaterial({ color: BODY, metalness: 0.1, roughness: 0.6, flatShading: true })
    const line = new THREE.LineBasicMaterial({ color: EDGE })
    owned.push(geo, edges, body, line)
    group.add(new THREE.Mesh(geo, body), new THREE.LineSegments(edges, line))
  }
  group.rotation.x = -Math.PI / 2 // the machine's Z up is the picture's up
  scene.add(group)
  const box = new THREE.Box3().setFromObject(group)
  if (box.isEmpty()) { owned.forEach(o => o.dispose()); return null }
  const centre = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3()).length() || 1
  const half = size * 0.36
  const camera = new THREE.OrthographicCamera(-half * W / H, half * W / H, half, -half, -size * 10, size * 10)
  camera.position.copy(centre).add(new THREE.Vector3(1, 0.85, 1).normalize().multiplyScalar(size * 2))
  camera.lookAt(centre)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.4))
  const sun = new THREE.DirectionalLight(0xffffff, 1.6)
  sun.position.set(size, size * 2, size * 1.5)
  scene.add(sun)
  try {
    r.render(scene, camera)
    return r.domElement.toDataURL('image/png')
  } catch { return null } finally { owned.forEach(o => o.dispose()) }
}

const pictures = new Map<string, Promise<string | null>>()
let queue: Promise<unknown> = Promise.resolve()

/** The part's 3D picture (a PNG data URL), drawn once per key, one at a time. */
export function partThumbnail(key: string, rows: readonly ImportedGeometry[]): Promise<string | null> {
  const known = pictures.get(key)
  if (known !== undefined) return known
  const next = queue.then(async () => {
    const meshes = (await Promise.all(rows.map(trianglesOf))).filter((m): m is Triangles => m !== null)
    if (meshes.length === 0) return null
    sharedRenderer()
    await recovery?.ready()
    return draw(meshes)
  }).catch(() => null)
  queue = next
  pictures.set(key, next)
  return next
}

/** A 3D part's picture for its card; null while it draws, or when there is none. */
export function usePartThumbnail(p: LibraryPart, geometry: readonly ImportedGeometry[]): string | null {
  const rows = p.definition === '3d' ? bodyRowsOfPart(geometry, p) : []
  const key = rows.length === 0 ? null : thumbnailKey(p, rows)
  const [shown, setShown] = useState<{ key: string; url: string | null } | null>(null)
  useEffect(() => {
    if (key === null) return
    let live = true
    void partThumbnail(key, rows).then(url => { if (live) setShown({ key, url }) })
    return () => { live = false }
    // rows are read through `key` (it names every row and body version)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return shown !== null && shown.key === key ? shown.url : null
}
