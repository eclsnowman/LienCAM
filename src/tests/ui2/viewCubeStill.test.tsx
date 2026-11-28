// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Quaternion, Euler } from 'three'
import { ViewCube } from '../../components/kit'
import type { ViewCubePose } from '../../components/kit'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
it('reserves one envelope across all poses, and only remeasures when labels resize', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('kit-viewcube-facelabel') ? 65 : 12 })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(16)
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({ borderLeftWidth: '1.5px', borderRightWidth: '1.5px' } as CSSStyleDeclaration)
  const listeners = new Set<() => void>()
  let q: readonly [number, number, number, number] = [0, 0, 0, 1]
  const pose: ViewCubePose = { get: () => q, subscribe: f => { listeners.add(f); return () => { listeners.delete(f) } } }
  const { container } = render(<ViewCube pose={pose} onView={() => {}} faceLabels={{ top: 'Top', bottom: 'Bottom', front: 'Front', back: 'Back', left: 'Left', right: 'Right', iso: 'Iso' }} />)
  const scene = container.querySelector<HTMLElement>('.kit-viewcube-cube')!
  const size = [scene.style.width, scene.style.height]
  expect(parseFloat(size[0])).toBeGreaterThan(65 * Math.sqrt(3))
  for (let i = 0; i < 100; i++) {
    q = new Quaternion().setFromEuler(new Euler(i * .17, i * .31, i * .43)).toArray()
    act(() => listeners.forEach(f => f()))
    expect([scene.style.width, scene.style.height]).toEqual(size)
  }
  // Owner 2026-11-17 (P4): an unchanged pose must not churn style attributes.
  const turn = container.querySelector<HTMLElement>('.kit-viewcube-turn')!
  const writes = vi.spyOn(Object.getPrototypeOf(turn.style), 'transform', 'set')
  const still = q
  act(() => {
    for (let i = 0; i < 40; i++) {
      const delta = (i % 2 ? 1 : -1) * Number.EPSILON
      q = [still[0] + delta, still[1] + delta, still[2] + delta, still[3] + delta]
      listeners.forEach(f => f())
    }
  })
  expect(writes).not.toHaveBeenCalled()
})

it('remeasures after label resize while keeping complete names', () => {
  let resize = () => {}
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect() {}
  })
  let width = 30
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('kit-viewcube-facelabel') ? width : 12 })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(16)
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({ borderLeftWidth: '1.5px', borderRightWidth: '1.5px' } as CSSStyleDeclaration)
  const { container, unmount } = render(<ViewCube onView={() => {}} faceLabels={{ top: 'Oben', bottom: 'Unterseite', front: 'Vorne', back: 'Hinten', left: 'Links', right: 'Rechts', iso: 'Iso' }} />)
  const turn = container.querySelector<HTMLElement>('.kit-viewcube-turn')!
  expect(turn.style.getPropertyValue('--kit-cube-edge')).toBe('52px')
  width = 84
  act(resize)
  expect(turn.style.getPropertyValue('--kit-cube-edge')).toBe('87px')
  expect(container.querySelector('.kit-viewcube-facelabel')?.textContent).toBe('Vorne')
  expect([...container.querySelectorAll('.kit-viewcube-facelabel')].map(l => l.textContent)).toContain('Unterseite')
  unmount()
  act(resize) // a queued observer/font callback cannot touch the unmounted cube
  vi.unstubAllGlobals()
})
