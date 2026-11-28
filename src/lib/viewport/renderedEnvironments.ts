import * as THREE from 'three'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import studioUrl from './lighting/hdri/studio.hdr?url'
import shopUrl from './lighting/hdri/shop.hdr?url'
import sunsetUrl from './lighting/hdri/sunset.hdr?url'
import outdoorUrl from './lighting/hdri/outdoor.hdr?url'

/** The Rendered look's light. 'default' is the private baked studio of
 * renderedMaterials (unchanged); the others are CC0 Poly Haven HDRIs
 * (sources and licence: lighting/hdri/README.md). */
export const RENDERED_ENVIRONMENTS = ['default', 'studio', 'shop', 'sunset', 'outdoor'] as const
export type RenderedEnvironmentId = typeof RENDERED_ENVIRONMENTS[number]
export const DEFAULT_RENDERED_ENVIRONMENT = 'default' satisfies RenderedEnvironmentId

interface HdriSource {
  readonly url: string
  /** Scales the HDRI so its solid-angle mean radiance sits near the default
   * studio's: switching light changes its character, not the whole exposure. */
  readonly gain: number
  /** Turn about Z (radians), so the brightest region lights from the front left. */
  readonly turn: number
}

const HDRI: Record<Exclude<RenderedEnvironmentId, 'default'>, HdriSource> = {
  studio: { url: studioUrl, gain: 0.9, turn: 0 },
  shop: { url: shopUrl, gain: 1.15, turn: 0 },
  sunset: { url: sunsetUrl, gain: 1.8, turn: 0 },
  outdoor: { url: outdoorUrl, gain: 1.2, turn: 0 },
}

/** Exposure range in stops; 0 leaves the Rendered look exactly as it was. */
export const RENDERED_EXPOSURE_MIN = -2
export const RENDERED_EXPOSURE_MAX = 2
export const clampExposure = (stops: number) =>
  Number.isFinite(stops) ? THREE.MathUtils.clamp(stops, RENDERED_EXPOSURE_MIN, RENDERED_EXPOSURE_MAX) : 0
export const exposureScale = (stops: number) => 2 ** clampExposure(stops)

/** Parsed equirect pixels per HDRI, kept for the page: a new viewport (and a
 * new GL context) bakes from these without fetching or parsing again. */
const parsed = new Map<string, Promise<THREE.DataTexture>>()
let fetchImpl: (url: string) => Promise<ArrayBuffer> = async url => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HDRI ${url}: ${response.status}`)
  return response.arrayBuffer()
}
/** Test seam: replace how HDRI bytes are fetched. */
export function setHdriFetch(next: typeof fetchImpl) { fetchImpl = next; parsed.clear() }

function loadEquirect(url: string): Promise<THREE.DataTexture> {
  let pending = parsed.get(url)
  if (!pending) {
    pending = fetchImpl(url).then(buffer => {
      const data = new HDRLoader().setDataType(THREE.HalfFloatType).parse(buffer)
      const texture = new THREE.DataTexture(data.data, data.width, data.height, THREE.RGBAFormat, data.type)
      texture.mapping = THREE.EquirectangularReflectionMapping
      texture.colorSpace = THREE.LinearSRGBColorSpace
      texture.minFilter = THREE.LinearFilter
      texture.magFilter = THREE.LinearFilter
      texture.generateMipmaps = false
      texture.flipY = true
      texture.needsUpdate = true
      return texture
    })
    // a failed fetch is not remembered: the next pick tries again
    pending.catch(() => { if (parsed.get(url) === pending) parsed.delete(url) })
    parsed.set(url, pending)
  }
  return pending
}

/** Bake one HDRI into a PMREM target the same size and type as the default
 * studio (cube 256, half float), so every rendered material keeps its compiled
 * program when the light changes. The scene is Z-up: the HDRI's +Y sky is
 * turned to +Z, as RoomEnvironment is in buildEnvironment. */
export async function bakeRenderedEnvironment(renderer: THREE.WebGLRenderer, id: Exclude<RenderedEnvironmentId, 'default'>): Promise<THREE.WebGLRenderTarget> {
  const source = HDRI[id]
  const equirect = await loadEquirect(source.url)
  const room = new THREE.Scene()
  const geometry = new THREE.SphereGeometry(20, 64, 32)
  const material = new THREE.MeshBasicMaterial({ map: equirect, side: THREE.BackSide, toneMapped: false, depthWrite: false })
  material.color.setScalar(source.gain)
  const dome = new THREE.Mesh(geometry, material)
  dome.rotation.set(Math.PI / 2, source.turn, 0)
  room.add(dome)
  const pmrem = new THREE.PMREMGenerator(renderer)
  try {
    return pmrem.fromScene(room, 0, 0.1, 100, { size: 256 })
  } finally {
    pmrem.dispose(); geometry.dispose(); material.dispose()
  }
}
