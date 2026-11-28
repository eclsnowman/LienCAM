// @vitest-environment jsdom
// The selected nest summary and its return route to the New UI editor.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import type { NestRecord } from '../../types'

// jsdom's built-in localStorage is broken under vitest's node launch flags, and
// the Zustand store uses persist() which writes on every set(). Install a
// minimal in-memory Storage shim BEFORE importing the store. Pure test
// scaffolding; no app change. (Mirrors DesignTreeAutoStock.smoke.test.tsx.)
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

const { PropertiesPanel } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')

afterEach(cleanup)

// The store is a process singleton; reset to a clean project before each test so
// the tests are order-independent.
beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
  })
})

// A minimal, type-valid NestRecord with one source and >=1 placement so the
// summary renders the placed/requested + utilization + the source row.
function seedNest(): NestRecord {
  const nest: NestRecord = {
    id: 'nest-pp-1',
    name: 'Test Nest',
    sheet: { width: 300, height: 200 },
    style: 'arbitrary',
    spacing: { partGap: 1, sheetMargin: 2, windowGap: 0 },
    solver: { kind: 'fixSheet' },
    seed: 42,
    sources: [{ geometryId: 'g-src', quantity: 4 }],
    placements: [
      { partId: 'g-src', instanceId: 'i-0', x: 0, y: 0, rotationDeg: 0, depth: 0 },
      { partId: 'g-src', instanceId: 'i-1', x: 50, y: 0, rotationDeg: 0, depth: 0 },
    ],
    unplaced: [{ partId: 'g-src', count: 2 }],
    utilization: 0.625,
    computeTimeMs: 1234,
  }
  act(() => {
    // Seed one geometry so the source row resolves a NAME (not the raw id).
    useCamStore.getState().addGeometry({
      id: 'g-src', name: 'WidgetPart', filename: 'w.stl', type: 'mesh', format: 'stl',
      boundingBox: {
        min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 },
        size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 },
      },
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    })
    useCamStore.setState((s) => ({ project: { ...s.project, nests: [nest] } }))
    useCamStore.getState().setSelectedNest(nest.id)
  })
  return nest
}

// P6 Item 3b / ADR 0024 Amd 1: inject a setup whose operation is a SEED op for
// the nest source (op.params.geometryId === source.geometryId) carrying a
// computed seed-local toolpath. estimateNestCutTimeMs now TIMES the full
// expanded multi-copy stream (all copies + inter-copy travel), so the op must
// carry toolpathMoves for the expansion to be non-empty. A simple two-point
// feed cut at a known feed makes the per-copy cut deterministic.
describe('New UI selected nest summary', () => {
  it('shows the kept nest name, placed count and utilization', () => {
    seedNest()
    render(<PropertiesPanel />)
    const card = screen.getByTestId('nest-summary-card')
    expect(card.textContent).toContain('Test Nest')
    expect(card.textContent).toContain('2')
    expect(card.textContent).toContain('63 %')
  })

  it('opens the same nest in the New UI editor without replacing it', () => {
    const nest = seedNest()
    render(<PropertiesPanel />)
    fireEvent.click(screen.getByTestId('nest-context-edit'))
    expect(useCamStore.getState().activeModal).toBe('new-nest')
    expect(useCamStore.getState().nestEditTarget).toBe(nest.id)
    expect(useCamStore.getState().project.nests).toHaveLength(1)
  })
})
