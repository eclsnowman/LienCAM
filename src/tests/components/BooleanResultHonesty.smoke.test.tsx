// @vitest-environment jsdom
// MSH-4-BOOLEAN-EDIT Stage 2: the honesty surfaces render correctly - the
// Properties Panel facts (exact vs approximate + op + operands + stats) and the
// DesignTree approx/exact badge. Render-gate rule: real render, not just logic.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  },
  configurable: true,
})

const { PartCard } = await import('../../ui2/setup/cards')
const { PartsSection } = await import('../../ui2/setup/sections')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { useCamStore } = await import('../../store')
import type { ImportedGeometry } from '../../types'

afterEach(cleanup)

function resultGeo(approximate: boolean): ImportedGeometry {
  return {
    id: 'r1', name: 'scan (subtract)', filename: 'scan (subtract).stl', type: 'mesh', format: 'stl',
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    approximate,
    booleanProvenance: {
      op: 'difference', sourceMeshId: 'm', sourceMeshName: 'scan', modelBodyId: 'b', modelBodyName: 'Block',
      triangleCount: 240, volumeMm3: 874.5, curvedFaceCount: approximate ? 3 : 0,
    },
  }
}
const plainGeo: ImportedGeometry = {
  id: 'g1', name: 'part', filename: 'part.stl', type: 'mesh', format: 'stl',
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 }, size: { x: 1, y: 1, z: 1 }, center: { x: .5, y: .5, z: .5 } },
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
}

// Owner 2026-10-31 / ADR-0040: provenance stays out of the live Part card;
// Edit boolean is now in the part's New UI context menu.
function show(geo: ImportedGeometry) {
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [geo] } }))
    useCamStore.getState().setSelectedGeometry(geo.id)
  })
  render(<><PartCard /><PartsSection /><ContextMenuHost /></>)
  fireEvent.contextMenu(screen.getByTestId(`browser-row-part:${geo.id}`))
}

describe('boolean result honesty on the New UI Part card and menu', () => {
  it.each([false, true])('a boolean result (approximate=%s) exposes Edit boolean without provenance rows', (approximate) => {
    show(resultGeo(approximate))
    for (const gone of ['Result', 'Boolean op', 'Source mesh', 'Model body', 'Triangles', 'Volume', 'Curved faces', '874.50 mm3']) {
      expect(screen.queryByText(gone)).toBeNull()
    }
    expect(screen.getByRole('menuitem', { name: /Edit boolean/ })).toBeTruthy()
  })

  it('a plain imported mesh has no boolean provenance or Edit boolean action', () => {
    show(plainGeo)
    expect(screen.queryByTestId('geo-boolean-fidelity')).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Edit boolean/ })).toBeNull()
    expect(screen.getByTestId('part-card')).toBeTruthy()
  })
})
