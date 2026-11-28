import { afterEach, expect, it, vi } from 'vitest'
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three'
import { applyVisibleFrame, visibleFrame } from '../../lib/viewport/visibleFrame'

afterEach(() => vi.unstubAllGlobals())

it.each(['orthographic', 'perspective'])('preserves the former clear-area projection and full-canvas ray picking (%s)', kind => {
  const left = 320, right = 380, height = 874, width = 1202
  // Inside the floating CAM workspace only: since the Control and Simulate frames read their own panels,
  // a stub that matched every selector would also claim to be the Control floating view.
  const canvas = { clientWidth: width + left + right, clientHeight: height,
    closest: (selector: string) => selector.includes('.ui2-cam[data-floating') ? {} : null } as unknown as HTMLElement
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (key: string) => key === '--ui2-browser-inset' ? `${left}px` : `${right}px` }))
  const camera = kind === 'orthographic' ? new OrthographicCamera(-width / height * 100, width / height * 100, 100, -100, .1, 10000)
    : new PerspectiveCamera(45, width / height, .1, 10000)
  camera.position.set(500,-400,350); camera.up.set(0,0,1); camera.lookAt(0,0,0); camera.updateMatrixWorld()
  camera.zoom = 1.7; camera.updateProjectionMatrix()
  const samples = [[0,0,0],[80,18,16],[-40,30,10],[120,80,-8]]
  const before = samples.map(p => new Vector3(...p).project(camera))
  applyVisibleFrame(camera, canvas)
  expect(visibleFrame(canvas).width).toBe(width)
  for (const [i,p] of samples.entries()) {
    const point = new Vector3(...p).project(camera)
    const x = (point.x + 1) * canvas.clientWidth / 2, y = (1 - point.y) * height / 2
    expect(x).toBeCloseTo(left + (before[i].x + 1) * width / 2, 8)
    expect(y).toBeCloseTo((1 - before[i].y) * height / 2, 8)
    expect(point.clone().unproject(camera).distanceTo(new Vector3(...p))).toBeLessThan(1e-8)
  }
  // Newly uncovered left and right edges have finite, invertible rays, too.
  for (const x of [-.99,.99]) {
    const screen = new Vector3(x,.2,.1)
    const world = screen.clone().unproject(camera)
    expect(world.project(camera).distanceTo(screen)).toBeLessThan(1e-8)
  }
})

it('leaves a Control/legacy projection unchanged', () => {
  const canvas = { clientWidth: 800, clientHeight: 600, closest: () => null } as unknown as HTMLElement
  const camera = new OrthographicCamera(-100,100,75,-75,.1,10000)
  const before = camera.projectionMatrix.clone()
  applyVisibleFrame(camera,canvas)
  expect(camera.projectionMatrix.equals(before)).toBe(true)
  expect(camera.view).toBeNull()
})
