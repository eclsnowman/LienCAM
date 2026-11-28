import { assetUrl } from '../assetUrl'
import type { DenoiseInput, DenoiseTiming, TraceDenoiser } from './renderedDenoise'

/** V5-OIDN: Open Image Denoise (Intel's learned denoiser) on WebGPU through
 * oidn-web (MIT). Weights: rt_hdr_alb_nrm.tza from RenderKit/oidn-weights
 * (Apache-2.0, public/oidn/LICENSE-oidn-weights.txt), the HDR colour + albedo
 * + normal model. It learned to remove low-frequency noise along curved faces
 * that an edge-stopping filter must keep (round 4: metal troughs).
 * The package and weights load only when the trace starts (dynamic import,
 * fetched weights), never with the app. */
export const OIDN_WEIGHTS = 'oidn/rt_hdr_alb_nrm.tza'

type Rgba8 = { data: Uint8ClampedArray; width: number; height: number }
interface UNetLike {
  tileExecute(o: {
    color: { data: Float32Array; width: number; height: number }; albedo: Rgba8; normal: Rgba8
    done(out: { data: Float32Array }): void; error?(reason: unknown): void
  }): () => void
  dispose(): void
}
export interface OidnLib { initUNetFromURL(url: string, backend: undefined, options: { aux: boolean; hdr: boolean }): Promise<UNetLike> }

/** The guides as OIDN reads them (8-bit, value / 255): albedo as is, and the
 * normal re-centred so an uncovered pixel holds a zero normal (128), not -1.
 * Our AOVs are premultiplied by coverage, as is the colour: a rim pixel holds
 * the pixel average of what it covers, which is what OIDN's guides are. */
export function oidnGuides(albedo: Float32Array, normal: Float32Array, width: number, height: number) {
  const a = new Uint8ClampedArray(width * height * 4), n = new Uint8ClampedArray(width * height * 4)
  for (let p = 0; p < width * height; p++) {
    const cover = normal[p * 4 + 3]
    for (let c = 0; c < 3; c++) {
      a[p * 4 + c] = Math.round(albedo[p * 4 + c] * 255)
      // AOV holds (n * 0.5 + 0.5) x cover; the premultiplied normal is (2 v - cover).
      n[p * 4 + c] = Math.round(((normal[p * 4 + c] * 2 - cover) * 0.5 + 0.5) * 255)
    }
    a[p * 4 + 3] = n[p * 4 + 3] = 255
  }
  return { albedo: { data: a, width, height }, normal: { data: n, width, height } }
}

export class OidnDenoiser implements TraceDenoiser {
  readonly name = 'oidn'
  lost = false
  private readonly unet: UNetLike
  private constructor(unet: UNetLike) { this.unet = unet }

  static async load(lib: () => Promise<OidnLib> = () => import('oidn-web') as unknown as Promise<OidnLib>, url = assetUrl(OIDN_WEIGHTS)) {
    const { initUNetFromURL } = await lib()
    return new OidnDenoiser(await initUNetFromURL(url, undefined, { aux: true, hdr: true }))
  }

  denoise(input: DenoiseInput): Promise<{ image: Float32Array; timing: DenoiseTiming }> {
    const { width, height, color, albedo, normal } = input
    const size = width * height * 4
    if (color.length !== size || albedo.length !== size || normal.length !== size) return Promise.reject(new Error(`Denoise: images must be ${width}x${height} RGBA float`))
    if (this.lost) return Promise.reject(new Error('Denoise: Open Image Denoise device lost'))
    const t0 = performance.now()
    const guides = oidnGuides(albedo, normal, width, height)
    const t1 = performance.now()
    return new Promise((resolve, reject) => {
      this.unet.tileExecute({
        color: { data: color, width, height }, ...guides,
        done: out => {
          // Background keeps the traced colour (black); the presenter's coverage hides it.
          const image = new Float32Array(out.data)
          for (let p = 0; p < width * height; p++) image[p * 4 + 3] = color[p * 4 + 3]
          const t2 = performance.now()
          resolve({ image, timing: { uploadMs: t1 - t0, gpuMs: t2 - t1, totalMs: t2 - t0 } })
        },
        error: reason => { this.lost = true; reject(reason instanceof Error ? reason : new Error(String(reason))) },
      })
    })
  }

  dispose() { this.unet.dispose() }
}

/** The app's loader for chooseTraceDenoise({ oidn }). */
export const loadOidnDenoiser = () => OidnDenoiser.load()
