// LATER-40: a sphere in the edges-only (Wireframe) display must keep its outline as the camera turns,
// and a flat-faced body must gain nothing (its existing edges stay exactly as they were).
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { curvedTriangleData, silhouetteSegmentsFor, SILHOUETTE_TRIANGLE_STRIDE } from '../../viewport3d/bodySilhouette'

function arrays(geometry: THREE.BufferGeometry) {
  return {
    p: geometry.getAttribute('position').array as Float32Array,
    n: geometry.getAttribute('normal').array as Float32Array,
    i: geometry.getIndex()?.array as Uint32Array | Uint16Array,
  }
}

const R = 20

describe('LATER-40 silhouette outline of curved faces', () => {
  const sphere = arrays(new THREE.SphereGeometry(R, 64, 32))
  const data = curvedTriangleData(sphere.p, sphere.n, sphere.i)

  it.each([
    ['front, orthographic', { orthoDir: [0, -1, 0] as const }],
    ['top, orthographic', { orthoDir: [0, 0, 1] as const }],
    ['iso, orthographic', { orthoDir: [1 / Math.sqrt(3), -1 / Math.sqrt(3), 1 / Math.sqrt(3)] as const }],
    ['iso, perspective close', { eye: [60, -60, 60] as const }],
    ['low oblique, perspective', { eye: [90, 30, -15] as const }],
  ])('a sphere shows one closed outline at its rim (%s)', (_name, view) => {
    const segs = silhouetteSegmentsFor(data, view)
    expect(segs.length).toBeGreaterThan(40)
    // Every outline point lies on the sphere and on the rim seen from that eye: for an orthographic
    // view the rim is the great circle across the view direction; for an eye point it is where the
    // line of sight just grazes the surface (n . (eye - p) = 0).
    let length = 0
    for (const [a, b] of segs) {
      length += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      for (const q of [a, b]) {
        const r = Math.hypot(...q)
        expect(Math.abs(r - R)).toBeLessThan(0.15)
        const d = 'eye' in view ? view.eye : view.orthoDir
        const v = 'eye' in view ? [d[0] - q[0], d[1] - q[1], d[2] - q[2]] : [...d]
        const grazing = (q[0] * v[0] + q[1] * v[1] + q[2] * v[2]) / (r * Math.hypot(...v))
        expect(Math.abs(grazing)).toBeLessThan(0.06)
      }
    }
    // Closed: the rim's length is that of its circle (2 pi times its radius).
    const eye = 'eye' in view ? Math.hypot(...view.eye) : Infinity
    const rimRadius = Number.isFinite(eye) ? R * Math.sqrt(1 - (R / eye) ** 2) : R
    expect(length).toBeGreaterThan(2 * Math.PI * rimRadius * 0.97)
    expect(length).toBeLessThan(2 * Math.PI * rimRadius * 1.03)
  })

  it('a box has no curved triangles, so its display gains nothing', () => {
    const box = arrays(new THREE.BoxGeometry(30, 20, 10))
    expect(curvedTriangleData(box.p, box.n, box.i).length).toBe(0)
  })

  it('a cylinder outlines only its two side lines, not its flat caps', () => {
    const cyl = arrays(new THREE.CylinderGeometry(12, 12, 30, 64, 1))
    const tris = curvedTriangleData(cyl.p, cyl.n, cyl.i)
    expect(tris.length / SILHOUETTE_TRIANGLE_STRIDE).toBe(64 * 2)
    // Looking along +Z at a Y-axis cylinder: two straight lines at x = +-12 running the full height.
    const segs = silhouetteSegmentsFor(tris, { orthoDir: [0, 0, 1] })
    const xs = new Set(segs.flatMap(([a, b]) => [a, b]).map((q) => Math.round(Math.abs(q[0]))))
    expect([...xs]).toEqual([12])
    const height = segs.reduce((sum, [a, b]) => sum + Math.abs(b[1] - a[1]), 0)
    expect(height).toBeCloseTo(60, 0)
  })

  it('collapsed (hidden) triangles drop out', () => {
    const p = new Float32Array(sphere.p)
    for (let k = 0; k < p.length; k++) p[k] = 0
    expect(curvedTriangleData(p, sphere.n, sphere.i).length).toBe(0)
  })
})
