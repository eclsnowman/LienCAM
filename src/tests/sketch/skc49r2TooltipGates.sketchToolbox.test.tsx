// @vitest-environment jsdom
// The New UI Finish command discards blank sketches and keeps dimension-only content.

import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { SketchToolbox } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')
const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const {
  injectSketchAnchors, SKETCH_ORIGIN_ENTITY_ID, SKETCH_AXIS_X_ENTITY_ID,
} = await import('../../lib/sketch/sketchAnchors')

afterEach(cleanup)
beforeEach(() => act(() => useCamStore.getState().newProject()))

function anchoredSketch() {
  return injectSketchAnchors(createBlankSketch('layer-1'), { x: 0, y: 0 })
}

describe('WO SKC-49-R2: New UI Finish keeps user content after stripping anchors', () => {
  it('Finish discards an anchor-only blank sketch', async () => {
    act(() => { useCamStore.setState(s => ({ workspace: 'cam', viewer: { ...s.viewer, mode: 'sketch' }, activeSketch: anchoredSketch() })) })
    render(<SketchToolbox />)
    const finish = screen.getByTestId('sketch-finish')
    expect(screen.getByRole('button', { name: 'Finish' })).toBe(finish)
    fireEvent.click(finish)
    await waitFor(() => expect(useCamStore.getState().activeSketch).toBeNull())
  })

  it('Finish keeps a dimension-only sketch', async () => {
    const sk = anchoredSketch()
    act(() => {
      useCamStore.setState(s => ({
        workspace: 'cam', viewer: { ...s.viewer, mode: 'sketch' },
        activeSketch: {
          ...sk,
          dimensions: [{
            id: 'axis-only-dim', kind: 'distancePL', driving: true, value: 5,
            point: { entityId: SKETCH_ORIGIN_ENTITY_ID, site: 'self' },
            line: SKETCH_AXIS_X_ENTITY_ID,
          }],
        },
      }))
    })
    render(<SketchToolbox />)
    const finish = screen.getByTestId('sketch-finish')
    expect(screen.getByRole('button', { name: 'Finish' })).toBe(finish)
    fireEvent.click(finish)
    await waitFor(() => expect(useCamStore.getState().activeSketch).toBeNull())
    expect(useCamStore.getState().project.geometry.some(g => g.sketches?.some(sk => sk.dimensions.some(d => d.id === 'axis-only-dim')))).toBe(true)
  })
})
