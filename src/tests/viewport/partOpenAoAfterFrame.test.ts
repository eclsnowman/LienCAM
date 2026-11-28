// Part-open step 3: a small Model-page body (under the worker threshold) no longer bakes its AO
// inside applyBodyAO, ahead of the first frame that shows it. It gets the flat all-1 attribute at
// once and bakes on the page thread after the next frame, landing exactly the AO the inline bake
// gave, so the settled frame is unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { AO_ATTRIBUTE, AO_OFF_THREAD_KEY, AO_OFF_THREAD_MIN_VERTICES, AO_SKIP_KEY, applyBodyAO, computeVertexAO, onBodyAoLanded, setAoWorkerFactory } from '../../lib/viewport/lighting/vertexAO'

/** A small box-like body: a 12 x 12 height field with a raised block, under the worker threshold. */
function smallBody(): THREE.BufferGeometry {
  const n = 12
  const pos = new Float32Array(n * n * 3)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = (j * n + i) * 3
    pos[k] = i * 5; pos[k + 1] = j * 5; pos[k + 2] = i > 3 && i < 8 && j > 3 && j < 8 ? 10 : 0
  }
  const index: number[] = []
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1
    index.push(a, b, d, a, d, c)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}
function mesh(userData: Record<string, boolean>): THREE.Mesh {
  const g = smallBody()
  Object.assign(g.userData, userData)
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial())
}
const aoOf = (m: THREE.Mesh) => Array.from(m.geometry.getAttribute(AO_ATTRIBUTE).array as Float32Array)

let frames: Array<() => void> = []
beforeEach(() => {
  vi.useFakeTimers()
  frames = []
  vi.stubGlobal('window', {})
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { frames.push(cb); return frames.length })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => {} })
  setAoWorkerFactory(() => { throw new Error('a small body must not start a worker') })
})
afterEach(() => { setAoWorkerFactory(undefined); vi.unstubAllGlobals(); vi.useRealTimers() })
const drawFrame = () => { const due = frames; frames = []; due.forEach(f => f()) }

describe('part-open step 3: a small body bakes its AO after the frame that shows it', () => {
  it('flat at once, nothing baked before the frame, then exactly the inline AO', () => {
    expect(12 * 12).toBeLessThan(AO_OFF_THREAD_MIN_VERTICES)
    const expected = Array.from(computeVertexAO(smallBody()).ao)
    expect(expected.some(v => v < 1)).toBe(true)
    const landed = vi.fn()
    const off = onBodyAoLanded(landed)
    const m = mesh({ [AO_OFF_THREAD_KEY]: true })

    expect(applyBodyAO(m).vertices).toBe(0)
    const placeholder = m.geometry.getAttribute(AO_ATTRIBUTE)
    expect(aoOf(m).every(v => v === 1)).toBe(true)
    vi.runAllTimers()
    expect(aoOf(m).every(v => v === 1)).toBe(true) // still waiting for the frame
    expect(landed).not.toHaveBeenCalled()

    drawFrame()
    vi.runAllTimers()
    expect(aoOf(m)).toEqual(expected)
    expect(m.geometry.getAttribute(AO_ATTRIBUTE)).toBe(placeholder)
    expect(landed).toHaveBeenCalledWith(m)
    off()
  })

  it('a replaced or disposed geometry never gets the late bake', () => {
    const m = mesh({ [AO_OFF_THREAD_KEY]: true })
    applyBodyAO(m)
    const first = m.geometry
    const second = smallBody()
    Object.assign(second.userData, { [AO_OFF_THREAD_KEY]: true })
    m.geometry = second
    applyBodyAO(m)
    const other = mesh({ [AO_OFF_THREAD_KEY]: true })
    applyBodyAO(other)
    other.geometry.dispose()
    drawFrame(); vi.runAllTimers()
    expect((first.getAttribute(AO_ATTRIBUTE).array as Float32Array).every(v => v === 1)).toBe(true)
    expect(aoOf(other).every(v => v === 1)).toBe(true)
    expect(aoOf(m)).toEqual(Array.from(computeVertexAO(smallBody()).ao))
  })

  it('the coarse pass, a body that did not opt in, and a cached AO behave as before', () => {
    const coarse = mesh({ [AO_OFF_THREAD_KEY]: true, [AO_SKIP_KEY]: true })
    applyBodyAO(coarse)
    drawFrame(); vi.runAllTimers()
    expect(aoOf(coarse).every(v => v === 1)).toBe(true)
    const cam = mesh({})
    const camResult = applyBodyAO(cam)
    expect(camResult.vertices).toBe(144)
    const cached = mesh({ [AO_OFF_THREAD_KEY]: true })
    expect(applyBodyAO(cached, camResult.ao).vertices).toBe(144)
    expect(frames).toHaveLength(0)
  })
})
