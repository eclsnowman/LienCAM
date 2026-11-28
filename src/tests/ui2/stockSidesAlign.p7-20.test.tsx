// @vitest-environment jsdom
// P7-20 (outside audit 11-25): stock margins per side and quick align.
//   1 Auto stock: Left / Right / Front / Back margins replace the one Sides margin. Unequal sides
//     pad the box side by side (left -X, right +X, front -Y, back +Y); four equal sides save as the
//     one Sides margin with no per-side record, so a stock saved before this loads and pads unchanged.
//   2 Fixed stock: Align part buttons slide the stock round its parts (left, right, front, back,
//     centre). The parts stay put; a work origin on a stock corner follows the corner, so the
//     program follows the part's new place in the stock. A locked stock does not move.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import type { ImportedGeometry, Setup } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { addAutoStockRow, setPartStock } = await import('../../store/slices/setup')
const { autoSideMargins, sideMarginsPatch } = await import('../../kernel/world/autoMargins')
const { alignedStockPosition, alignPartInSetupStock, setSetupStockSide } = await import('../../ui2/setup/setupStock')
const { deriveStockBounds } = await import('../../store/stockAssignment')
const { deriveAutoStockBounds } = await import('../../store/dispatchGeo')

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }

/** A 40 x 20 x 10 part with its min corner at the world origin. */
function geo(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true, ...pose,
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
  } as ImportedGeometry
}

/** Plate in a named auto stock; Setup A cuts it with its zero on the stock's front-left top corner. */
function autoJob(): { stockId: string } {
  let stockId = ''
  act(() => {
    state().addGeometry(geo('plate'))
    stockId = addAutoStockRow(n => `Auto Stock ${n}`)
    setPartStock('plate', stockId)
    const setup = {
      id: 'sa', name: 'Setup A', stock: {}, operations: [], notes: '',
      wcs: { label: 'G54', stockId, origin: { x: 0, y: 0, z: 0 }, originBinding: { kind: 'stock_corner', stockId, cornerRow: 2, cornerCol: 0, cornerFace: 'top' } },
      partLinks: [{ id: 'l', partId: 'plate', partKind: 'geometry', pose, turn: 'none' }],
    } as unknown as Setup
    useCamStore.setState(st => ({ project: { ...st.project, setups: [setup], activeSetupId: 'sa' } }))
  })
  return { stockId }
}

/** The same job on an oversized 100 x 80 x 12 fixed block, min corner at (-30, -30, -2). */
function fixedJob(locked = false): { stockId: string } {
  const stockId = 'blank'
  act(() => {
    state().addGeometry(geo('plate'))
    state().addFixedStock({ id: stockId, name: 'Blank', width: 100, height: 80, depth: 12, position: { x: -30, y: -30, z: -2 }, ...(locked ? { locked } : {}) })
    setPartStock('plate', stockId)
    const setup = {
      id: 'sa', name: 'Setup A', stock: {}, operations: [], notes: '',
      wcs: { label: 'G54', stockId, origin: { x: 0, y: 0, z: 0 }, originBinding: { kind: 'stock_corner', stockId, cornerRow: 2, cornerCol: 0, cornerFace: 'top' } },
      partLinks: [{ id: 'l', partId: 'plate', partKind: 'geometry', pose, turn: 'none' }],
    } as unknown as Setup
    useCamStore.setState(st => ({ project: { ...st.project, setups: [setup], activeSetupId: 'sa' } }))
  })
  return { stockId }
}

const renderCard = () => {
  const card = (registration.propertiesCards ?? []).filter(c => c.workspace === 'setup').sort((a, b) => a.order - b.order).find(c => c.matches(state()))
  const C = card!.Component
  return render(<C />)
}
const typeInto = (testId: string, value: string) => {
  const input = within(screen.getByTestId(testId)).getByRole('textbox')
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
const physical = (id: string) => state().project.stocks!.find(s => s.id === id)!
const wcsOrigin = () => state().project.setups.find(s => s.id === 'sa')!.wcs.origin

beforeEach(() => { act(() => { state().closeModal(); state().newProject(); state().setWorkspace('cam') }) })
afterEach(() => { cleanup() })

describe('per-side margins: the rule', () => {
  it('a side not named takes the one Sides margin', () => {
    expect(autoSideMargins({ autoOffsetXY: 5 })).toEqual({ left: 5, right: 5, front: 5, back: 5 })
    expect(autoSideMargins({ autoOffsetXY: 5, autoOffsetSides: { left: 1, right: 2, front: 3, back: 4 } })).toEqual({ left: 1, right: 2, front: 3, back: 4 })
  })
  it('four equal sides fold back to the one Sides margin; unequal sides keep a record', () => {
    expect(sideMarginsPatch({ autoOffsetXY: 5 }, { left: 0 })).toEqual({ autoOffsetXY: 5, autoOffsetSides: { left: 0, right: 5, front: 5, back: 5 } })
    expect(sideMarginsPatch({ autoOffsetXY: 5, autoOffsetSides: { left: 3, right: 3, front: 3, back: 9 } }, { back: 3 })).toEqual({ autoOffsetXY: 3, autoOffsetSides: undefined })
  })
  it('a stock with no per-side record pads exactly as before (old projects)', () => {
    const geometry = [geo('plate')]
    const box = deriveAutoStockBounds(geometry, { mode: 'auto', autoOffsetXY: 5, autoOffsetZTop: 2, autoOffsetZBottom: 0 })
    expect(box).toEqual({ min: { x: -5, y: -5, z: 0 }, max: { x: 45, y: 25, z: 12 } })
  })
})

describe('Auto stock: Left / Right / Front / Back', () => {
  it('the card shows four side margins, not one Sides', () => {
    autoJob()
    renderCard()
    expect(screen.queryByTestId('setup-stock-offset-xy')).toBeNull()
    for (const side of ['left', 'right', 'front', 'back']) expect(screen.getByTestId(`setup-stock-offset-${side}`)).toBeTruthy()
  })

  it('5 / 0 / 0 / 5 pads only the left and back, and the front-left zero follows the box', () => {
    const { stockId } = autoJob()
    renderCard()
    typeInto('setup-stock-offset-left', '5')
    typeInto('setup-stock-offset-right', '0')
    typeInto('setup-stock-offset-front', '0')
    typeInto('setup-stock-offset-back', '5')
    const auto = state().project.sceneStock.autoStocks!.find(a => a.id === stockId)!
    expect(auto.autoOffsetSides).toEqual({ left: 5, right: 0, front: 0, back: 5 })
    const b = physical(stockId).bounds
    expect([b.min.x, b.min.y, b.max.x, b.max.y]).toEqual([-5, 0, 40, 25])
    // the same box through the per-stock derive every compute path reads
    const derived = deriveStockBounds(physical(stockId), state().project.geometry, auto)!
    expect([derived.min.x, derived.min.y, derived.max.x, derived.max.y]).toEqual([-5, 0, 40, 25])
    expect([wcsOrigin()?.x, wcsOrigin()?.y]).toEqual([-5, 0])
  })

  it('setting the sides equal again saves the one Sides margin, as an old project has it', () => {
    const { stockId } = autoJob()
    act(() => { setSetupStockSide('sa', 'left', 2) })
    act(() => { for (const side of ['right', 'front', 'back'] as const) setSetupStockSide('sa', side, 2) })
    const auto = state().project.sceneStock.autoStocks!.find(a => a.id === stockId)!
    expect(auto.autoOffsetXY).toBe(2)
    expect(auto.autoOffsetSides).toBeUndefined()
  })
})

describe('Fixed stock: Align part', () => {
  it('the place math: flush to one side, or centred; Z untouched', () => {
    const stock = { width: 100, height: 80, position: { x: -30, y: -30, z: -2 } }
    const parts = { min: { x: 0, y: 0 }, max: { x: 40, y: 20 } }
    expect(alignedStockPosition(stock, parts, 'left')).toEqual({ x: 0, y: -30, z: -2 })
    expect(alignedStockPosition(stock, parts, 'right')).toEqual({ x: -60, y: -30, z: -2 })
    expect(alignedStockPosition(stock, parts, 'front')).toEqual({ x: -30, y: 0, z: -2 })
    expect(alignedStockPosition(stock, parts, 'back')).toEqual({ x: -30, y: -60, z: -2 })
    expect(alignedStockPosition(stock, parts, 'centre')).toEqual({ x: -30, y: -30, z: -2 })
  })

  it('front then left puts the part in the front-left corner; the part stays, the zero follows the stock', () => {
    const { stockId } = fixedJob()
    renderCard()
    const align = screen.getByTestId('setup-stock-align')
    act(() => { fireEvent.click(within(align).getByTestId('setup-stock-align-front')) })
    act(() => { fireEvent.click(within(align).getByTestId('setup-stock-align-left')) })
    const fixed = state().project.sceneStock.fixedStocks.find(f => f.id === stockId)!
    expect(fixed.position).toEqual({ x: 0, y: 0, z: -2 })
    expect(state().project.geometry.find(g => g.id === 'plate')!.position).toEqual({ x: 0, y: 0, z: 0 })
    expect(state().project.geometry.find(g => g.id === 'plate')!.stockId).toBe(stockId)
    expect(physical(stockId).position).toEqual({ x: 0, y: 0, z: -2 })
    expect(wcsOrigin()).toEqual({ x: 0, y: 0, z: 10 })
  })

  it('right and back put the part against the far sides; centre puts it back in the middle', () => {
    const { stockId } = fixedJob()
    const pos = () => state().project.sceneStock.fixedStocks.find(f => f.id === stockId)!.position
    act(() => { alignPartInSetupStock('sa', 'right') })
    act(() => { alignPartInSetupStock('sa', 'back') })
    expect(pos()).toEqual({ x: -60, y: -60, z: -2 })
    expect([wcsOrigin()?.x, wcsOrigin()?.y]).toEqual([-60, -60])
    act(() => { alignPartInSetupStock('sa', 'centre') })
    expect(pos()).toEqual({ x: -30, y: -30, z: -2 })
  })

  it('a locked stock does not move, and its buttons show the lock', () => {
    const { stockId } = fixedJob(true)
    renderCard()
    const left = screen.getByTestId('setup-stock-align-left')
    expect(left.getAttribute('aria-disabled') === 'true' || (left as HTMLButtonElement).disabled).toBe(true)
    act(() => { alignPartInSetupStock('sa', 'left') })
    expect(state().project.sceneStock.fixedStocks.find(f => f.id === stockId)!.position).toEqual({ x: -30, y: -30, z: -2 })
  })
})

// Review 11-26 (Codex, 127bc192): a box change outdates ready paths even when the origin stays put.
// (moved check: reviewStockInvalidation.p7-20.test.tsx:202 'a right-only margin edit invalidates paths
// even when the origin stays put' -> the first test below)
describe('a changed stock box outdates its setups\' ready paths', () => {
  const readyOp = (setupId = 'sa') => act(() => { useCamStore.setState(st => ({ project: {
    ...st.project, setups: st.project.setups.map(s => s.id !== setupId ? s : ({ ...s,
      operations: [{ id: `op-${s.id}`, name: 'Face', type: 'face', status: 'ready', toolpathMoves: [{ x: 0, y: 0, z: 0, type: 'rapid' }] }] as never,
    })),
  } })) })
  const status = (setupId = 'sa') => state().project.setups.find(s => s.id === setupId)!.operations[0].status
  const setOrigin = (cornerRow: number, cornerCol: number) => act(() => { useCamStore.setState(st => ({ project: {
    ...st.project, setups: st.project.setups.map(s => ({ ...s, wcs: { ...s.wcs, originBinding: { ...(s.wcs as { originBinding: object }).originBinding, cornerRow, cornerCol } } })) as never,
  } })) })

  it('a right-only margin edit with a front-left zero: origin stays, the path is outdated', () => {
    const { stockId } = autoJob()
    act(() => { setSetupStockSide('sa', 'left', 5) })
    const before = { ...wcsOrigin() }
    readyOp()
    act(() => { setSetupStockSide('sa', 'right', 10) })
    expect(physical(stockId).bounds.max.x).toBe(50)
    expect(wcsOrigin()).toEqual(before)
    expect(status()).toBe('outdated')
    expect(state().project.setups[0].operations[0].toolpathMoves).toBeUndefined()
  })

  it('a back-only edit with a front-left zero, and a left/front-only edit with a back-right zero', () => {
    autoJob()
    readyOp()
    act(() => { setSetupStockSide('sa', 'back', 9) })
    expect(status()).toBe('outdated')
    setOrigin(0, 2)
    act(() => { setSetupStockSide('sa', 'back', 9) })
    readyOp()
    act(() => { setSetupStockSide('sa', 'left', 1) })
    expect(status()).toBe('outdated')
    readyOp()
    act(() => { setSetupStockSide('sa', 'front', 2) })
    expect(status()).toBe('outdated')
  })

  it('a part-pinned origin: a side edit still outdates the path', () => {
    autoJob()
    act(() => { useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(s => ({ ...s,
      wcs: { label: 'G54', stockId: s.wcs.stockId, origin: { x: 0, y: 0, z: 10 } } })) as never } })) })
    readyOp()
    act(() => { setSetupStockSide('sa', 'right', 12) })
    expect(status()).toBe('outdated')
  })

  it('a shared stock outdates both setups; another stock\'s setup and a no-op edit stay ready', () => {
    const { stockId } = autoJob()
    act(() => {
      state().addGeometry({ ...geo('knob'), position: { x: 200, y: 0, z: 0 } } as ImportedGeometry)
      const other = addAutoStockRow(n => `Auto Stock ${n}`)
      setPartStock('knob', other)
      const base = state().project.setups[0]
      useCamStore.setState(st => ({ project: { ...st.project, setups: [
        ...st.project.setups,
        { ...base, id: 'sb', name: 'Setup B', wcs: { ...base.wcs, label: 'G55' } },
        { ...base, id: 'sc', name: 'Setup C', wcs: { label: 'G56', stockId: other, origin: { x: 0, y: 0, z: 0 } }, partLinks: [] },
      ] as never } }))
    })
    for (const id of ['sa', 'sb', 'sc']) readyOp(id)
    act(() => { setSetupStockSide('sa', 'left', 5) })
    expect(['sa', 'sb', 'sc'].map(status)).toEqual(['ready', 'ready', 'ready'])
    act(() => { setSetupStockSide('sa', 'right', 8) })
    expect(['sa', 'sb', 'sc'].map(status)).toEqual(['outdated', 'outdated', 'ready'])
    expect(stockId).toBeTruthy()
  })

  it('Align part with a part-pinned origin outdates the path; centring an already centred part does nothing', () => {
    fixedJob()
    act(() => { useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(s => ({ ...s,
      wcs: { label: 'G54', stockId: s.wcs.stockId, origin: { x: 0, y: 0, z: 10 } } })) as never } })) })
    readyOp()
    act(() => { alignPartInSetupStock('sa', 'centre') })
    expect(status()).toBe('ready')
    act(() => { alignPartInSetupStock('sa', 'left') })
    expect(status()).toBe('outdated')
  })
})

