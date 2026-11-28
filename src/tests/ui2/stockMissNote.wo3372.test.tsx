// @vitest-environment jsdom
// WO-3372: a generated operation whose cutting moves never touch the stock shows one plain note
// on its card; an operation that cuts shows nothing new.
// Owner 11-18: no text under a row in the operations list. The row is one line with a warn dot;
// hovering names the problem (the row's tooltip); the reason is read on the card.
// The real fixture-plate example, with its own stock and tools; the operation's moves are set as a
// generation leaves them (generation itself needs the workers jsdom does not have).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { typedMock } from '../support/typedMock'
import type { Operation, ToolpathMove } from '../../types'
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn().mockResolvedValue(undefined), loadCachedSTL: vi.fn().mockResolvedValue(null), removeCachedSTL: vi.fn().mockResolvedValue(undefined),
}))
const { useCamStore } = await import('../../store')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { OperationPropertiesCard } = await import('../../ui2/operation-card')
const { stockBox, setupStock } = await import('../../lib/workholding/stockSeat')

const plate = readFileSync('examples/01-fixture-plate/fixture-plate.camproject', 'utf8')
const state = () => useCamStore.getState()

/** Contour 4 as generated, with its cutting moves at these heights / this X shift. */
function generated(cutZ: number, shiftX = 0): Operation {
  const s = state()
  const setup = s.project.setups[0]
  const box = stockBox(setupStock(s.project, setup.id)!)
  const midY = (box.min.y + box.max.y) / 2
  const moves: ToolpathMove[] = [
    { type: 'rapid', x: box.min.x + 10 + shiftX, y: midY, z: box.max.z + 15 },
    { type: 'feed', x: box.min.x + 10 + shiftX, y: midY, z: cutZ, feed: 600 },
    { type: 'feed', x: box.max.x - 10 + shiftX, y: midY, z: cutZ, feed: 600 },
    { type: 'rapid', x: box.max.x - 10 + shiftX, y: midY, z: box.max.z + 15 },
  ]
  const op = setup.operations.find(o => o.name === 'Contour 4')!
  const next = { ...op, status: 'ready' as const, toolpathMoves: moves }
  useCamStore.setState({ project: { ...s.project, setups: s.project.setups.map(x => x.id !== setup.id ? x : { ...x, operations: x.operations.map(o => o.id === op.id ? next : o) }), activeSetupId: setup.id, activeOperationId: op.id } })
  return next
}

beforeEach(async () => {
  await act(async () => { await state().loadProjectFromFile(plate) })
  state().setWorkspace('cam')
  state().setViewerMode('toolpath')
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('an operation that never touches the stock', () => {
  it('every cut above the stock: a warn dot on its row (no text under it), the note on its card', () => {
    const top = stockBox(setupStock(state().project, state().project.setups[0].id)!).max.z
    const op = generated(top + 5)
    render(<><OperationsSection /><OperationPropertiesCard /></>)
    expect(screen.queryByTestId(`ui2-op-stock-miss-${op.id}`)).toBeNull()
    const line = screen.getByTestId(`ui2-op-line-${op.id}`)
    expect(line.querySelectorAll('p')).toHaveLength(0)
    expect(line.textContent).not.toMatch(/Cuts nothing/)
    expect(line.getAttribute('data-tooltip')).toBe('Cuts nothing')
    expect(screen.getByTestId(`ui2-op-${op.id}`).getAttribute('data-status')).toBe('warn')
    expect(screen.getByTestId('operation-card-stock-miss').textContent).toBe('Cuts nothing: every cut is above the stock. Check its heights.')
    expect(screen.getAllByText(/Cuts nothing/)).toHaveLength(1)
    // the pill reads the same state as the line: never a green Ready above "Cuts nothing"
    expect(screen.getByTestId('operation-card-state').textContent).toBe('Nothing to cut')
  })

  it('every cut beside the stock: the note names the geometry or the stock', () => {
    const op = generated(-2, 1000)
    render(<><OperationsSection /><OperationPropertiesCard /></>)
    expect(screen.getByTestId(`ui2-op-line-${op.id}`).getAttribute('data-tooltip')).toBe('Cuts nothing')
    expect(screen.getByTestId('operation-card-stock-miss').textContent).toBe('Cuts nothing: every cut is outside the stock. Check its geometry or the stock.')
    expect(screen.getAllByText(/Cuts nothing/)).toHaveLength(1)
  })

  it('an operation that cuts shows nothing new, nor does one not generated yet', () => {
    const top = stockBox(setupStock(state().project, state().project.setups[0].id)!).max.z
    generated(top - 1)
    render(<><OperationsSection /><OperationPropertiesCard /></>)
    expect(screen.queryByText(/Cuts nothing/)).toBeNull()
    cleanup()
    const s = state()
    useCamStore.setState({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: x.operations.map(o => o.name === 'Contour 4' ? { ...o, status: 'outdated' as const, toolpathMoves: o.toolpathMoves!.map(m => ({ ...m, z: top + 5 })) } : o) })) } })
    render(<OperationsSection />)
    expect(screen.queryByText(/Cuts nothing/)).toBeNull()
  })

  it('a part edited in Design: the row stays one line with a warn dot; no "Part changed" button under it', () => {
    const s = state()
    const op = s.project.setups[0].operations.find(o => o.name === 'Contour 4')!
    useCamStore.setState({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: x.operations.map(o => o.id === op.id ? { ...o, status: 'outdated' as const, outdatedReason: { kind: 'parts' } as never } : o) })) } })
    render(<OperationsSection />)
    const line = screen.getByTestId(`ui2-op-line-${op.id}`)
    expect(screen.queryByTestId(`ui2-op-regenerate-${op.id}`)).toBeNull()
    expect(line.querySelectorAll('.ui2-op-part-changed')).toHaveLength(0)
    expect(screen.getByTestId(`ui2-op-${op.id}`).getAttribute('data-status')).toBe('warn')
  })

  it('no row of the operations list has a paragraph of text under it', () => {
    const top = stockBox(setupStock(state().project, state().project.setups[0].id)!).max.z
    generated(top + 5)
    const { container } = render(<OperationsSection />)
    expect(container.querySelectorAll('[data-testid^="ui2-op-line-"] p')).toHaveLength(0)
  })
})
