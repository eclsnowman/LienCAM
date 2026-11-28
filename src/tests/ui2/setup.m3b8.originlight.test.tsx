// @vitest-environment jsdom
// M3 B8 round 6 (lead review of the Work origin picker):
//   1 A point on the stock plate hovered or tabbed to lights where the origin would land on the stock in the
//     3D view (the view's zero-point preview); leaving it, picking it or leaving Stock corner clears it, the
//     view's WCS axes then standing on the picked point.
//   2 "Pick stock and origin in viewport" is a visible button at the top of Stock corner, above the plate,
//     as in the Edit Setup window, with a tooltip.
//   3 The B8 words are in German, French and Spanish, every English key, and the card shows them.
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
await import('../../ui2/registry')
const { SetupDialog } = await import('../../ui2/setup/SetupDialog')
const { SetupFormCard } = await import('../../ui2/setup/SetupFormCard')
const { TOOLTIP_DELAY_MS } = await import('../../components/kit')
const { ENGLISH_CATALOG, loadCatalog } = await import('../../i18n/catalogs')
const { applyLanguage } = await import('../../i18n')
const SetupHost = () => <><SetupDialog /><SetupFormCard /></>

type P = { x: number; y: number; z: number } | null
function geo(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 }, size: { x: 80, y: 60, z: 20 }, center: { x: 40, y: 30, z: 10 } },
  } as ImportedGeometry
}
const state = () => useCamStore.getState()
const q = (id: string) => screen.queryByTestId(id)
const wait = (ms: number) => act(() => new Promise<void>(r => { setTimeout(r, ms) }))
let lights: P[] = []
const lastLight = () => lights.at(-1)

beforeEach(() => {
  lights = []
  act(() => {
    state().newProject()
    state().closeModal()
    state().setWorkspace('cam')
    state().addGeometry(geo('p1'))
  })
  // the view measures the stock (an 80 x 60 x 20 block from the origin) and records its preview light
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    enterWCSGizmoMode: () => {}, exitWCSGizmoMode: () => {}, setWCSOrigin: () => {},
    getStockBounds: () => ({ min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 } }),
    setZeroPointPreview: (p: P) => { lights.push(p) },
  }
})
afterEach(async () => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__cncViewport
  await act(async () => { await applyLanguage('en') })
})

describe('the hovered point is lit on the stock in the 3D view', () => {
  it('hovering a point lights the stock there, leaving it clears the light', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const backRight = q('setup-corner-0-2')
    expect(backRight).not.toBeNull()
    fireEvent.mouseEnter(backRight!)
    expect(lastLight()).toEqual({ x: 80, y: 60, z: 20 })
    fireEvent.mouseLeave(backRight!)
    expect(lastLight()).toBeNull()
    fireEvent.mouseEnter(q('setup-corner-1-1')!)
    expect(lastLight()).toEqual({ x: 40, y: 30, z: 20 })
  })

  it('a point tabbed to is lit too, on the bottom face when Bottom is chosen', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const bottom = screen.queryByRole('radio', { name: /bottom/i })
    expect(bottom).not.toBeNull()
    act(() => { fireEvent.click(bottom!) })
    const frontLeft = q('setup-corner-2-0')
    expect(frontLeft).not.toBeNull()
    fireEvent.focus(frontLeft!)
    expect(lastLight()).toEqual({ x: 0, y: 0, z: 0 })
    fireEvent.blur(frontLeft!)
    expect(lastLight()).toBeNull()
  })

  it('picking the point, or leaving Stock corner, clears the light', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const frontRight = q('setup-corner-2-2')
    expect(frontRight).not.toBeNull()
    fireEvent.mouseEnter(frontRight!)
    expect(lastLight()).toEqual({ x: 80, y: 0, z: 20 })
    act(() => { fireEvent.click(frontRight!) })
    expect(lastLight()).toBeNull()
    fireEvent.mouseEnter(frontRight!)
    expect(lastLight()).not.toBeNull()
    act(() => { fireEvent.click(q('setup-origin-mode-manual')!) })
    expect(q('setup-corner-plate')).toBeNull()
    expect(lastLight()).toBeNull()
  })
})

describe('Pick stock and origin in viewport', () => {
  it('is the first thing in Stock corner, above the plate, with a tooltip', async () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const pick = q('setup-pick-stock-corner')
    const plate = q('setup-corner-plate')
    const modes = q('setup-origin-mode')
    expect(pick).not.toBeNull()
    expect(plate).not.toBeNull()
    // in the same section as the mode row, after it and before the plate
    expect(pick!.compareDocumentPosition(modes!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(pick!.compareDocumentPosition(plate!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const section = modes!.closest('[data-kit="Section"]')
    expect(section).not.toBeNull()
    expect(pick!.closest('[data-kit="Section"]')).toBe(section)
    expect(pick!.textContent).toContain('Pick stock and origin in viewport')
    fireEvent.mouseEnter(pick!)
    await wait(TOOLTIP_DELAY_MS + 30)
    expect(document.querySelector('.kit-tooltip')?.textContent).toBe('Click the stock in the view where the origin goes')
  })
})

describe('the B8 words in German, French and Spanish', () => {
  const keysOf = (tree: unknown, at = ''): string[] =>
    typeof tree === 'string' ? [at] : Object.entries(tree as Record<string, unknown>).flatMap(([k, v]) => keysOf(v, at ? `${at}.${k}` : k))

  it.each(['de', 'fr', 'es'])('%s has every English key of the area', async (lang) => {
    const catalog = await loadCatalog(lang)
    const area = catalog['ui2-setup.m3b8']
    expect(area, `${lang} ui2-setup.m3b8`).toBeDefined()
    expect(keysOf(area).sort()).toEqual(keysOf(ENGLISH_CATALOG['ui2-setup.m3b8']).sort())
  })

  it('the card shows the German tooltip on the pick button', async () => {
    await act(async () => { await applyLanguage('de') })
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const pick = q('setup-pick-stock-corner')
    expect(pick).not.toBeNull()
    fireEvent.mouseEnter(pick!)
    await wait(TOOLTIP_DELAY_MS + 30)
    expect(document.querySelector('.kit-tooltip')?.textContent).toBe('Das Rohteil in der Ansicht dort anklicken, wo der Nullpunkt liegen soll')
  })
})
