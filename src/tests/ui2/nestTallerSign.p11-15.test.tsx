// @vitest-environment jsdom
// P11-15 (owner 11-25 "do the rest the same way"): a 3D part that stands taller than the nest sheet is
// thick is a warning sign on its own row in the Nest card, with its words on hover. Before this fix the
// sign sat in a branch 3D rows never reach, so a too-tall part showed nothing at all.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { workspaceRegistry } = await import('../../ui2/registry')
const { NestHost } = await import('../../ui2/setup/NestHost')
const { NestCard } = await import('../../ui2/setup/NestCard')

/** A box body `h` tall in its own frame, as a model body's saved mesh. */
function box(w: number, d: number, h: number): { positions: number[]; indices: number[] } {
  const c = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]]
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
  return { positions: c.flat(), indices: faces.flat() }
}

function solid(id: string, name: string, h: number): ImportedGeometry {
  return {
    id, name, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 30, z: h }, size: { x: 40, y: 30, z: h }, center: { x: 20, y: 15, z: h / 2 } },
    modelBody: { display: box(40, 30, h) },
  } as unknown as ImportedGeometry
}

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.getState().closeModal()
    useCamStore.getState().setWorkspace('cam')
  })
})
afterEach(() => {
  cleanup()
  workspaceRegistry.exitMode('setup')
})

describe('P11-15 Nest: a 3D part taller than the sheet', () => {
  it('shows a sign on that part\'s row (words on hover), and none on a part that fits', () => {
    act(() => {
      useCamStore.getState().addGeometry(solid('tall', 'Tall block', 40))
      useCamStore.getState().addGeometry(solid('flat', 'Flat block', 6))
    })
    render(<><NestHost /><NestCard /></>)
    act(() => { useCamStore.getState().openModal('new-nest') })
    expect(screen.getByTestId('nest-part-3d-tall')).toBeTruthy()

    // a part is only weighed once it is in the nest
    for (const id of ['tall', 'flat']) {
      const toggle = screen.getByTestId(`nest-part-check-${id}`)
      fireEvent.click(toggle.querySelector('input') ?? toggle)
    }

    const sign = screen.getByTestId('nest-taller-than-sheet-tall')
    expect(sign.classList.contains('ui2-warn-sign')).toBe(true)
    expect(sign.textContent).toContain('Tall block')
    expect(screen.getByTestId('nest-part-row-tall').contains(sign), 'the sign is on the tall part\'s own row').toBe(true)
    expect(screen.queryByTestId('nest-taller-than-sheet-flat')).toBeNull()
    // no sentence printed across the card
    expect(screen.queryByTestId('nest-taller-than-sheet')).toBeNull()
  })
})
