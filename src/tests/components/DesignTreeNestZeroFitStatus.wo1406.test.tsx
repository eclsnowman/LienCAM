// @vitest-environment jsdom
// A completed zero-fit nest stays ready through the production New UI Calculate/Keep path.

import { it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'

// jsdom's built-in localStorage is broken under vitest's node launch flags, and
// the Zustand store uses persist() which writes on every set(). Install a
// minimal in-memory Storage shim BEFORE importing the store. Pure test
// scaffolding; no app change. Copied from DesignTreeNest.smoke.test.tsx.
const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { NestModal: DesignTree } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')

afterEach(cleanup)

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
  })
})

// A sourceable part: one closed square loop, so createNest resolves it into a
// real NestPart (createNest silently skips sources with no closed loops).
function addSourceGeometry(id: string, side = 10) {
  useCamStore.getState().addGeometry({
    id, name: `Part-${id}`, filename: `${id}.dxf`, type: 'curves_2d', format: 'dxf',
    boundingBox: {
      min: { x: 0, y: 0, z: 0 }, max: { x: side, y: side, z: 0 },
      size: { x: side, y: side, z: 0 }, center: { x: side / 2, y: side / 2, z: 0 },
    },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    loops: [
      { id: `${id}-outer`, layerId: 'L', closed: true, type: 'contour', area: side * side,
        points: [{ x: 0, y: 0 }, { x: side, y: 0 }, { x: side, y: side }, { x: 0, y: side }] },
    ],
    layers2d: [{ id: 'L', name: 'L', color: '#ffffff', visible: true }],
  })
}

it('a calculated zero-fit result is ready in the New UI card and can be kept', () => {
  act(() => addSourceGeometry('part'))
  const realCreateNest = useCamStore.getState().createNest
  const create = vi.spyOn(useCamStore.getState(), 'createNest').mockImplementation(params => {
    const id = realCreateNest(params)
    const nest = useCamStore.getState().project.nests!.find(n => n.id === id)!
    useCamStore.getState().applyNestResult(id, {
      placements: [], unplaced: nest.sources.map(s => ({ partId: s.geometryId, count: s.quantity })),
      utilization: 0, sheetUsed: { width: 200, height: 200 },
    })
    return id
  })
  try {
    render(<DesignTree />)
    act(() => useCamStore.getState().openModal('new-nest'))
    fireEvent.click(screen.getByTestId('nest-part-check-part').querySelector('input')!)
    fireEvent.click(screen.getByTestId('nest-calculate'))
    expect(create).toHaveBeenCalledOnce()
    expect(screen.getByTestId('nest-result').textContent).toContain('0')
    expect(screen.queryByTestId('nest-result-packing')).toBeNull()
    expect(screen.getByTestId('nest-accept').getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(screen.getByTestId('nest-accept'))
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(useCamStore.getState().project.nests![0]).toMatchObject({ status: 'ready', placements: [] })
  } finally { create.mockRestore() }
})
