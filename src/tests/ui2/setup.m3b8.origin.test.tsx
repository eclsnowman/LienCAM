// @vitest-environment jsdom
// M3 B8: the Work origin card's graphical picker (the owner's drive 10-31: "our old graphical system was more
// enjoyable to interact with"), driven through the card and the one setup form, as the shell mounts them.
//   1 The five ways to set the origin are an icon row, each with a tooltip; each one runs the form's own
//     mode (Snap's vertex pick, Manual's X/Y/Z, Gizmo's drag with Gizmo again ending it, Circular center).
//   2 Stock corner draws the stock from above with its nine points, the back above and the front below;
//     a point picked moves the origin there and is the one shown picked.
//   3 The ORIGIN readout shows X, Y and Z, each in its own axis colour.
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
const SetupHost = () => <><SetupDialog /><SetupFormCard /></>

function geo(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 }, size: { x: 80, y: 60, z: 20 }, center: { x: 40, y: 30, z: 10 } },
  } as ImportedGeometry
}
const state = () => useCamStore.getState()
const q = (id: string) => screen.queryByTestId(id)
const MODES = ['corner', 'snap', 'manual', 'gizmo', 'bore'] as const
const wait = (ms: number) => act(() => new Promise<void>(r => { setTimeout(r, ms) }))

beforeEach(() => {
  act(() => {
    state().newProject()
    state().closeModal()
    state().setWorkspace('cam')
    state().addGeometry(geo('p1'))
  })
  // the view measures the stock: an 80 x 60 x 20 block from the origin
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    enterWCSGizmoMode: () => {}, exitWCSGizmoMode: () => {}, setWCSOrigin: () => {},
    getStockBounds: () => ({ min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 } }),
  }
})
afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

describe('Work origin modes: an icon row with tooltips', () => {
  it('draws the five modes as icon buttons, Stock corner picked', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const row = q('setup-origin-mode')
    expect(row?.getAttribute('role')).toBe('radiogroup')
    for (const m of MODES) {
      const b = q(`setup-origin-mode-${m}`)
      expect(b, m).not.toBeNull()
      expect(b?.querySelector('.kit-icon[data-glyph]'), `${m} icon`).not.toBeNull()
    }
    expect(q('setup-origin-mode-corner')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('each tile label is one word, so it never wraps (spec 6.6)', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const labels = MODES.map(m => q(`setup-origin-mode-${m}`)?.querySelector('.kit-button-label')?.textContent ?? '')
    // before: 'Stock Corner' and 'Circular Center' wrapped onto two lines in the 340 px card
    expect(labels).toEqual(['Corner', 'Snap', 'Manual', 'Gizmo', 'Hole'])
  })

  it('each mode shows a tooltip that says what it does', async () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const tips: string[] = []
    for (const m of MODES) {
      const b = q(`setup-origin-mode-${m}`)
      expect(b, m).not.toBeNull()
      fireEvent.mouseEnter(b!)
      await wait(TOOLTIP_DELAY_MS + 30)
      tips.push(document.querySelector('.kit-tooltip')?.textContent ?? '')
      fireEvent.mouseLeave(b!)
    }
    expect(tips).toEqual([
      'Origin on a corner, an edge middle or the centre of the stock',
      'Origin on a point you click on a part',
      'Type the origin X, Y and Z',
      'Drag the origin in the view',
      'Origin on the centre of a hole or circle you click',
    ])
  })

  it('runs each mode as the Edit Setup window did; Gizmo pressed again ends dragging', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const press = (m: string) => { const b = q(`setup-origin-mode-${m}`); expect(b, m).not.toBeNull(); act(() => { fireEvent.click(b!) }) }
    press('snap')
    expect(q('setup-pick-vertex')).not.toBeNull()
    press('manual')
    expect(['x', 'y', 'z'].map(a => q(`setup-origin-${a}`) !== null)).toEqual([true, true, true])
    press('bore')
    expect(q('setup-circular-pick-button')).not.toBeNull()
    press('gizmo')
    expect(q('setup-gizmo-banner')).not.toBeNull()
    // repin (spec 6.6, labels never wrap): the tile says Exit; its tooltip says what it exits
    expect(q('setup-origin-mode-gizmo')?.textContent).toBe('Exit')
    press('gizmo')
    expect(q('setup-gizmo-banner')).toBeNull()
    expect(q('setup-origin-mode-corner')?.getAttribute('aria-pressed')).toBe('true')
  })
})

describe('Stock corner: the stock from above with its nine points', () => {
  it('draws the stock plate with nine points between Back and Front', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const plate = q('setup-corner-plate')
    expect(plate).not.toBeNull()
    expect(plate!.querySelectorAll('[role="radio"]')).toHaveLength(9)
    expect(plate!.textContent).toMatch(/Back \(Y\+\)[\s\S]*Front \(Y−\)/)
  })

  it('a point picked moves the origin there and shows as picked', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const read = (a: string) => Number((q(`setup-origin-readout-${a}`)?.textContent ?? '').replace(/^[XYZ]/, ''))
    const before = { x: read('x'), y: read('y') }
    const backRight = q('setup-corner-0-2')
    expect(backRight?.getAttribute('role')).toBe('radio')
    act(() => { fireEvent.click(backRight!) })
    expect(q('setup-corner-0-2')?.getAttribute('aria-checked')).toBe('true')
    expect(q('setup-corner-2-0')?.getAttribute('aria-checked')).toBe('false')
    // the back right of the stock is the front left moved by the stock's own width and depth
    expect(read('x') - before.x).toBeCloseTo(80, 3)
    expect(read('y') - before.y).toBeCloseTo(60, 3)
  })
})

describe('ORIGIN readout', () => {
  it('shows X, Y and Z each in its axis colour', () => {
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    const vals = ['x', 'y', 'z'].map(a => q(`setup-origin-readout-${a}`))
    expect(vals.map(v => v?.getAttribute('data-axis'))).toEqual(['x', 'y', 'z'])
    expect(q('setup-origin-readout')?.textContent).toMatch(/^Origin/)
  })
})
