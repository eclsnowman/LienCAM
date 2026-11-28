// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { SketchConfirmOverlay } from '../../lib/sketch/sketcher/overlays/SketchConfirmOverlay'
import { sketcherToolStore } from '../../lib/sketch/sketcher/toolStore'
import { sketcherTools } from '../../lib/sketch/sketcher/toolController'
import type { SketcherOverlaysPort } from '../../lib/sketch/sketcher/overlays/port'

afterEach(() => { cleanup(); vi.restoreAllMocks(); sketcherToolStore.__reset() })

function mount(defines = true, pattern = false) {
  sketcherToolStore.__reset()
  sketcherToolStore.setState({ tool: 'move', chain: { kind: 'transform', op: 'move', ids: ['c'], confirmed: true, base: { x: 0, y: 0 }, ref: { x: 1, y: 1 }, target: null, dx: 1, dy: 1, angleDeg: 0, factor: 1, keepOriginal: false } } as never)
  if (pattern) sketcherToolStore.setState({ tool: 'pattern-circular', chain: { kind: 'circpat', ids: ['c'], confirmed: true, center: { x: 0, y: 0 } }, circularPatternCount: 3, circularPatternAngleDeg: 30 } as never)
  const sketch = { id: 's', entities: [{ id: 'c', kind: 'circle', construction: false, center: { x: 0, y: 0 }, radius: 2 }], constraints: [], dimensions: [], layers: [], currentLayerId: 'l', solveStatus: null }
  const define = vi.fn(() => null)
  const port = { useIsSketchActive: () => true, useSketch: () => sketch, useDisplayUnits: () => 'mm', getSurface: () => ({ worldToScreen: (x: number, y: number) => ({ x, y }) }), ...(defines ? { defineParameter: define } : {}) } as unknown as SketcherOverlaysPort
  const apply = vi.spyOn(sketcherTools, 'overlayApply').mockImplementation(() => {})
  const view = render(<SketchConfirmOverlay port={port} />)
  return { ...view, define, apply }
}

it('delivers all pending in-view assignments through Enter and blur plus button Apply', () => {
  const { getByTestId, define, apply, unmount } = mount()
  const x = getByTestId('sketch-transform-box-dx')
  const y = getByTestId('sketch-transform-box-dy')
  fireEvent.focus(x); fireEvent.change(x, { target: { value: 'X = 10' } })
  fireEvent.blur(x, { relatedTarget: y })
  fireEvent.focus(y); fireEvent.change(y, { target: { value: 'Y = 20' } })
  fireEvent.keyDown(y, { key: 'Enter' })
  expect(define.mock.calls).toEqual([['X', '10'], ['Y', '20']])
  expect(define.mock.invocationCallOrder[1]).toBeLessThan(apply.mock.invocationCallOrder[0])
  expect(apply).toHaveBeenCalledTimes(1)
  expect(sketcherToolStore.getState().chain).toMatchObject({ dx: 10, dy: 20 })
  unmount(); vi.restoreAllMocks()

  const pattern = mount(true, true)
  const count = pattern.getByTestId('sketch-pattern-box-count')
  const angle = pattern.getByTestId('sketch-pattern-box-stepDeg')
  fireEvent.focus(count); fireEvent.change(count, { target: { value: 'N = 4' } })
  fireEvent.blur(count, { relatedTarget: angle })
  fireEvent.focus(angle); fireEvent.change(angle, { target: { value: 'A = 45' } })
  const button = pattern.container.querySelector('.sketch-prompt-btn-confirm')!
  fireEvent.blur(angle, { relatedTarget: button })
  fireEvent.click(button)
  expect(pattern.define.mock.calls).toEqual([['N', '4'], ['A', '45']])
  expect(pattern.define.mock.invocationCallOrder[1]).toBeLessThan(pattern.apply.mock.invocationCallOrder[0])
  expect(pattern.apply).toHaveBeenCalledTimes(1)
  expect(sketcherToolStore.getState()).toMatchObject({ circularPatternCount: 4, circularPatternAngleDeg: 45 })
})

it('refuses unavailable parameter assignment after blur followed by the normal Apply button', async () => {
  const { getByTestId, container, apply, unmount } = mount(false)
  const x = getByTestId('sketch-transform-box-dx')
  fireEvent.focus(x); fireEvent.change(x, { target: { value: 'X = 10' } })
  const button = container.querySelector('.sketch-prompt-btn-confirm')!
  fireEvent.blur(x, { relatedTarget: button })
  // The production frame loop restores the numeric display after leaving the box.
  // Apply must still see the assignment command after that refresh.
  await waitFor(() => expect((x as HTMLInputElement).value).toBe('10'))
  fireEvent.click(button)
  expect(apply).not.toHaveBeenCalled()
  expect(container.textContent).toContain('This sketch has no part parameters to name.')
  // Correcting the refused assignment to numeric-only shop text remains usable.
  fireEvent.change(x, { target: { value: '2 1/8' } })
  const y = getByTestId('sketch-transform-box-dy')
  fireEvent.blur(x, { relatedTarget: y })
  fireEvent.change(y, { target: { value: '2,5' } })
  fireEvent.keyDown(y, { key: 'Enter' })
  expect(apply).toHaveBeenCalledTimes(1)
  expect(sketcherToolStore.getState().chain).toMatchObject({ dx: 2.125, dy: 2.5 })
  unmount(); vi.restoreAllMocks()

  const pattern = mount(false, true)
  const count = pattern.getByTestId('sketch-pattern-box-count')
  const angle = pattern.getByTestId('sketch-pattern-box-stepDeg')
  fireEvent.change(count, { target: { value: 'N = 4' } })
  fireEvent.blur(count, { relatedTarget: angle })
  fireEvent.change(angle, { target: { value: '22,5' } })
  fireEvent.keyDown(angle, { key: 'Enter' })
  expect(pattern.apply).not.toHaveBeenCalled()
  expect(pattern.container.textContent).toContain('This sketch has no part parameters to name.')
  const patternButton = pattern.container.querySelector('.sketch-prompt-btn-confirm')!
  fireEvent.blur(angle, { relatedTarget: patternButton })
  fireEvent.click(patternButton)
  expect(pattern.apply).not.toHaveBeenCalled()
  fireEvent.change(count, { target: { value: '4' } })
  fireEvent.blur(count, { relatedTarget: patternButton })
  fireEvent.click(patternButton)
  expect(pattern.apply).toHaveBeenCalledTimes(1)
  expect(sketcherToolStore.getState()).toMatchObject({ circularPatternCount: 4, circularPatternAngleDeg: 22.5 })
})
