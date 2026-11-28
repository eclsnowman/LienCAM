// Owner 2026-11-08: "Each bed gets its own collapsible area in the tree." Parts are nested, not a registered peer section.
// @vitest-environment jsdom
// Part editor audit (11-04): Edit part on a DXF drawing adopts it as a part (one part editor). The
// drawing's own row carries that part (partItemId), yet the Parts tree also listed the part as an
// "empty model": a stray Leadscrew_Stepper_Mount row at the bottom of the tree after Done or Discard.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { PartsSection } = await import('../../ui2/setup/sections')
await import('../../ui2/registry')
const { adoptAsPart } = await import('../../store/slices/parts')

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const bbox = { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 0 }, size: { x: 40, y: 20, z: 0 }, center: { x: 20, y: 10, z: 0 } }
const Parts = () => { const P = PartsSection; return <P /> }
const modelItemRows = () => [...document.querySelectorAll('[data-testid^="browser-node-model-item:"]')]

beforeEach(() => {
  act(() => {
    state().newProject(); state().setWorkspace('cam')
    state().addGeometry({
      id: 'mount', name: 'Mount', filename: 'mount.dxf', type: 'sketch', format: 'dxf', loaded: true, ...pose, boundingBox: bbox,
      layers2d: [{ id: 'L1', name: 'Outline', color: '#00ffff', visible: true }],
      loops: [{ id: 'p1', layerId: 'L1', points: [], closed: true, type: 'contour', area: 100 }],
    } as unknown as ImportedGeometry)
  })
})
afterEach(() => { cleanup() })

describe('a drawing adopted as a part shows once in the Parts tree', () => {
  it('no separate empty-model row for the adopted part', () => {
    let id: string | null = null
    act(() => { id = adoptAsPart('mount') })
    expect(id).not.toBeNull()
    expect(state().project.modelItems?.some(m => m.id === id)).toBe(true)
    render(<Parts />)
    expect(screen.getAllByText('Mount').length).toBe(1)
    expect(modelItemRows()).toHaveLength(0)
  })

  it('a real empty model (New part, no body yet) still has its row', () => {
    act(() => { useCamStore.setState(st => ({ project: { ...st.project, modelItems: [...(st.project.modelItems ?? []), { id: 'empty1', name: 'Part 9', documentState: 'empty' }] } })) })
    render(<Parts />)
    expect(modelItemRows()).toHaveLength(1)
  })
})
