// @vitest-environment jsdom
// WO-3298 fix 2 and 5: the Control preview's layers in the New UI: Stock / Toolpath / Model /
// Owner 2026-11-09: layer toggles live in the shared Show menu.
// Grid (fix 5: Grid turns the grid off and back on, its frame picked beside it; the scene's ground
// and grid follow the shell's theme).
// Model is offered only for a program posted from this project; it is off until turned on, then
// the project's model bodies are drawn in program coordinates; off puts the scene back. With the
// New UI switch off the preview has no row and the scene is never touched by it.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { CNCViewport } from '../../lib/viewport/CNCViewport'
import { typedMock } from '../support/typedMock'

type Spies = Record<string, ReturnType<typeof vi.fn>>
const harness = vi.hoisted(() => {
  const instances: Spies[] = []
  class FakeViewport {
    renderToolpath = vi.fn()
    setToolMarkerPosition = vi.fn()
    dispose = vi.fn()
    setStockVisible = vi.fn()
    setWorkpieceVisible = vi.fn()
    setMachineVisible = vi.fn()
    showToolMarker = vi.fn()
    setActiveToolpathSegment = vi.fn()
    setMachinePreviewCoordinateFrame = vi.fn()
    fitToolpath = vi.fn()
    setIntendedStock = vi.fn()
    setToolpathVisible = vi.fn()
    setHiddenToolpathRoles = vi.fn()
    addModelBody = vi.fn()
    removeSTL = vi.fn()
    updateToolGeometry = vi.fn()
    setWorkpieceInProgramFrame = vi.fn()
    constructor() { instances.push(this as unknown as Spies) }
  }
  return { instances, FakeViewport }
})

vi.mock('../../lib/viewport/CNCViewport', () => typedMock<typeof import('../../lib/viewport/CNCViewport')>({
  CNCViewport: harness.FakeViewport as unknown as typeof CNCViewport,
}))

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
  configurable: true,
})
Object.defineProperty(globalThis, 'requestAnimationFrame', { value: vi.fn(() => 1), configurable: true })
Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: vi.fn(), configurable: true })

const { ProgramPreview, INTENDED_STOCK_HIDDEN_KEY } = await import('../../components/machine/ProgramPreview')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { usePreviewLayers } = await import('../../store/slices/control')


/** Open the same shared Show rows used by the other workspaces. */
function layerRow(): HTMLElement {
  const row = screen.queryByTestId('control-layer-row')
  expect(row, 'the permanent layer row').not.toBeNull()
  return row!
}
function chipRow(id: 'stock' | 'toolpath' | 'model' | 'grid' | 'intendedStock'): HTMLElement | null {
  const show = screen.getByTestId('control-preview-show')
  if (show.getAttribute('data-open') !== 'true') fireEvent.click(show.querySelector('.kit-showcard-header')!)
  expect(layerRow().querySelector('[data-row]')).toBeNull()
  return show.querySelector<HTMLElement>(`[data-row="${id}"]`)
}
function layer(id: 'stock' | 'toolpath' | 'model' | 'grid' | 'intendedStock'): HTMLInputElement {
  const el = chipRow(id)?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null
  expect(el, `the ${id} chip`).not.toBeNull()
  return el as HTMLInputElement
}

type Ctx = ReturnType<typeof useMachineControl.getState>['programContext']

function postedFrom(projectId: string | undefined): Ctx {
  return {
    version: 1,
    ...(projectId === undefined ? {} : { project: { id: projectId, name: 'p' } }),
    setup: { id: 's1', name: 'Top' },
    wcs: { fixtureOffset: 54, label: 'G54', origin: { x: 10, y: 20, z: 0 } },
    stock: { id: 'k1', name: 'Block', material: null, mode: 'explicit', coordinateSpace: 'world', position: { x: 0, y: 0, z: 0 }, bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } } },
    intent: { digest: 'x', toolDigest: 'x', postDigest: 'x' },
    postedAt: 0,
  } as unknown as Ctx
}

function projectWithOneModelBody() {
  useCamStore.setState((s) => ({
    project: {
      ...s.project,
      geometry: [{
        id: 'g1', name: 'Block body', format: 'model', color: '#889',
        modelItemId: 'item1',
        modelBody: { ref: { bodyId: 'b1', version: 1 }, display: { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], indices: [0, 1, 2] } },
      }],
      modelItemPlacements: [{ modelItemId: 'item1', position: { x: 15, y: 30, z: 2 }, rotation: { x: 0, y: 0, z: 0 } }],
    },
  }) as never)
}

function mount(context: Ctx) {
  useMachineControl.setState({
    programText: 'G21 G90 G54\nG0 X0 Y0 Z5\nG1 Z-1 F300\nG1 X40 Y0 F800\nM30\n',
    programContext: context,
    job: { ...useMachineControl.getState().job, name: 'part (posted)' },
    connectionPhase: 'connected',
    connectionKind: 'simulator',
  })
  render(<ProgramPreview />)
  return harness.instances[0]
}

beforeEach(() => {
  cleanup()
  mem.clear()
  harness.instances.length = 0
  usePreviewLayers.setState({ toolpath: true, model: false })
  useUiPrefs.setState({ collapsedPropsGroups: {} })
  projectWithOneModelBody()

})
afterEach(() => { cleanup();  })

describe('WO-3298 fix 2: the Control preview layer row', () => {
  // Owner 2026-11-09 9:01 AM CT: remove the top chip/help; offer a disabled Show row without stock.
  it.each([false, true])('offers Intended stock only in Show, with availability matching the active stock (context=%s)', async hasContext => {
    const vp = mount(hasContext ? postedFrom(useCamStore.getState().project.id) : null)
    await act(async () => {})
    expect(screen.queryByTestId('program-preview-intended-stock')).toBeNull()
    expect(screen.queryByTestId('program-preview-intended-stock-help')).toBeNull()
    const toggle = layer('intendedStock')
    expect(chipRow('intendedStock')?.textContent).toContain('Intended stock')
    expect(layerRow().querySelector('[data-row]')).toBeNull()
    expect(toggle.getAttribute('aria-disabled')).toBe(hasContext ? null : 'true')
    if (hasContext) {
      expect(toggle.checked).toBe(true)
      fireEvent.click(toggle)
      await act(async () => {})
      expect(toggle.checked).toBe(false)
      expect(layer('stock').checked).toBe(false)
      expect(useUiPrefs.getState().collapsedPropsGroups[INTENDED_STOCK_HIDDEN_KEY]).toBe(true)
      expect(vp.setIntendedStock).toHaveBeenLastCalledWith(null)
      fireEvent.click(toggle)
      await act(async () => {})
      expect(toggle.checked).toBe(true)
      expect(layer('stock').checked).toBe(true)
      expect(vp.setIntendedStock).toHaveBeenLastCalledWith(expect.objectContaining({ min: expect.anything(), max: expect.anything() }))
    } else {
      const field = toggle.closest('[data-unavailable]')!
      expect(field).not.toBeNull()
      expect(field.querySelector('[role="tooltip"]')?.textContent).toBe('The loaded program has no intended stock.')
      expect(toggle.getAttribute('aria-describedby')).toBe(field.querySelector('[role="tooltip"]')?.id)
      fireEvent.click(toggle)
      expect(toggle.checked).toBe(false)
      expect(useUiPrefs.getState().collapsedPropsGroups[INTENDED_STOCK_HIDDEN_KEY]).toBeUndefined()
    }
  })

  it('disables Intended stock when the active stock disappears or has no volume, preserving the saved preference', async () => {
    mount(postedFrom(useCamStore.getState().project.id))
    await act(async () => {})
    fireEvent.click(layer('intendedStock'))
    const context = postedFrom(useCamStore.getState().project.id)!
    act(() => { useMachineControl.setState({ programContext: { ...context, stock: { ...context.stock, bounds: { min: { x:0,y:0,z:0 }, max: { x:0,y:10,z:10 } } } } }) })
    await act(async () => {})
    expect(layer('intendedStock').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(layer('intendedStock'))
    expect(useUiPrefs.getState().collapsedPropsGroups[INTENDED_STOCK_HIDDEN_KEY]).toBe(true)
    act(() => { useMachineControl.setState({ programContext: null }) })
    expect(layer('intendedStock').getAttribute('aria-disabled')).toBe('true')
    act(() => { useMachineControl.setState({ programContext: context }) })
    expect(layer('intendedStock').getAttribute('aria-disabled')).toBeNull()
    expect(layer('intendedStock').checked).toBe(false)
  })

  it('opens the actual program move key in one click and filters those roles in the preview', async () => {
    useCamStore.setState(s => ({ viewer: { ...s.viewer, hiddenToolpathRoles: [] } }))
    const vp = mount(postedFrom(useCamStore.getState().project.id))
    await act(async () => {})
    const card = screen.getByTestId('control-preview-show')
    if (card.getAttribute('data-open') !== 'true') fireEvent.click(card.querySelector('.kit-showcard-header')!)
    const cut = card.querySelector<HTMLInputElement>('[data-row="cut"] input')!
    expect(cut.checked).toBe(true)
    expect(card.querySelector('[data-fold="group"]')).toBeNull()
    fireEvent.click(cut)
    expect(vp.setHiddenToolpathRoles).toHaveBeenLastCalledWith(new Set(['cut']))
    // Owner 2026-11-09: Show counts view layers too; Model and Cut are off.
    expect(card.querySelector('.kit-showcard-summary')?.textContent).toBe('all but 2')
  })
  it('offers Stock, Toolpath and Model for a program posted from this project, with Model off', async () => {
    const vp = mount(postedFrom(useCamStore.getState().project.id))
    await act(async () => {})
    expect(String(layer('stock').checked)).toBe('true')
    expect(String(layer('toolpath').checked)).toBe('true')
    expect(String(layer('model').checked)).toBe('false')
    expect(vp.addModelBody).not.toHaveBeenCalled()
  })

  it('draws the project bodies in program coordinates when Model is turned on, and takes them off again', async () => {
    const vp = mount(postedFrom(useCamStore.getState().project.id))
    await act(async () => {})
    fireEvent.click(layer('model'))
    await act(async () => {})
    expect(String(layer('model').checked)).toBe('true')
    expect(vp.addModelBody).toHaveBeenCalledTimes(1)
    // placed at world (15, 30, 2) minus the work origin (10, 20, 0)
    expect(vp.addModelBody).toHaveBeenCalledWith('g1', expect.anything(), 'Block body', { x: 5, y: 10, z: 2 }, expect.anything(), '#889')
    expect(vp.setWorkpieceVisible).toHaveBeenLastCalledWith(true)
    fireEvent.click(layer('model'))
    await act(async () => {})
    expect(vp.removeSTL).toHaveBeenCalledWith('g1')
    expect(vp.setWorkpieceVisible).toHaveBeenLastCalledWith(false)
    expect(String(layer('model').checked)).toBe('false')
  })

  it('puts the bodies in the program frame, so at a nonzero work offset they stay with the stock and the path', async () => {
    useMachineControl.setState({ offsets: { G54: [-100, -50, -2] }, activeWcs: 'G54', homed: true })
    const vp = mount(postedFrom(useCamStore.getState().project.id))
    await act(async () => {})
    fireEvent.click(layer('model'))
    await act(async () => {})
    // the viewport carries the workpiece group in the program frame (translated by the G54 origin
    // with the path), so a body at program position (5, 10, 2) lands at origin + (5, 10, 2)
    expect(vp.setWorkpieceInProgramFrame).toHaveBeenLastCalledWith(true)
    // in the frame before the first body is added, so its auto-fit frames it where it is drawn
    expect(vp.setWorkpieceInProgramFrame.mock.invocationCallOrder[0]).toBeLessThan(vp.addModelBody.mock.invocationCallOrder[0])
    expect(vp.addModelBody).toHaveBeenLastCalledWith('g1', expect.anything(), 'Block body', { x: 5, y: 10, z: 2 }, expect.anything(), '#889')
    fireEvent.click(layer('model'))
    await act(async () => {})
    expect(vp.setWorkpieceInProgramFrame).toHaveBeenLastCalledWith(false)
  })

  it('does not offer Model for a program posted from another project or from no project', async () => {
    mount(postedFrom('another-project'))
    await act(async () => {})
    expect(layer('stock')).toBeTruthy()
    expect(layer('toolpath')).toBeTruthy()
    expect(chipRow('model')).toBeNull()
    cleanup()
    harness.instances.length = 0
    mount(null)
    await act(async () => {})
    expect(chipRow('model')).toBeNull()
  })

  it('does not draw the bodies when Model was left on but the program is from another project', async () => {
    usePreviewLayers.setState({ model: true })
    const vp = mount(postedFrom('another-project'))
    await act(async () => {})
    expect(vp.addModelBody).not.toHaveBeenCalled()
  })

  it('Toolpath hides and shows the drawn path; Stock flips the shared intended-stock preference', async () => {
    const vp = mount(postedFrom(useCamStore.getState().project.id))
    await act(async () => {})
    fireEvent.click(layer('toolpath'))
    await act(async () => {})
    expect(vp.setToolpathVisible).toHaveBeenLastCalledWith(false)
    expect(String(layer('toolpath').checked)).toBe('false')
    fireEvent.click(layer('toolpath'))
    await act(async () => {})
    expect(vp.setToolpathVisible).toHaveBeenLastCalledWith(true)
    fireEvent.click(layer('stock'))
    await act(async () => {})
    expect(useUiPrefs.getState().collapsedPropsGroups[INTENDED_STOCK_HIDDEN_KEY]).toBe(true)
    expect(String(layer('stock').checked)).toBe('false')
  })

  it('applies the layer state kept from an earlier visit when the preview mounts again', async () => {
    usePreviewLayers.setState({ model: true, toolpath: false })
    const vp = mount(postedFrom(useCamStore.getState().project.id))
    await act(async () => {})
    expect(String(layer('model').checked)).toBe('true')
    expect(vp.addModelBody).toHaveBeenCalledTimes(1)
    expect(vp.setToolpathVisible).toHaveBeenLastCalledWith(false)
  })
})

describe('WO-3298 fix 2: registry and words', () => {
  it('the real registry collects Control\'s six view commands from the lane\'s own registration file', async () => {
    const { createDefaultRegistry } = await import('../../ui2/registry')
    const held = createDefaultRegistry().commandRegistry.list().map(c => c.id).filter(id => id.startsWith('control.view.'))
    expect(held).toEqual(['main', 'offsets', 'tools', 'probing', 'routines', 'machine'].map(v => `control.view.${v}`))
  })

  it('has every layer word in en, de, es and fr', async () => {
    // Reuse the existing preview layer words in all four languages.
    const catalogues = await Promise.all(['en', 'de', 'es', 'fr'].map(async lang =>
      (await import(`../../i18n/locales/${lang}/ui2-control-view.m3b13.ts`)).default as { row: Record<string, string> }))
    const keys = ['doneMoves', 'grid', 'intendedStock', 'model', 'stock', 'toolpath']
    for (const c of catalogues) {
      expect(Object.keys(c.row).sort()).toEqual(keys)
      for (const key of keys) expect(c.row[key].trim().length, key).toBeGreaterThan(0)
    }
  })
})

describe('WO-3298 fix 5: Grid in the layer row', () => {
  it('turns the grid off and back on to the frame it showed, with the frame picked beside it', async () => {
    mount(postedFrom(useCamStore.getState().project.id))
    await act(async () => {})
    // no stand-alone grid card in the New UI: the frame select rides in the row while Grid is on
    expect(screen.queryByTestId('program-preview-grid-control')).toBeNull()
    expect(String(layer('grid').checked)).toBe('true')
    const row = layerRow()
    const picker = () => row.querySelector<HTMLSelectElement>('[data-testid="program-preview-grid-label"]')
    expect(picker()?.value).toBe('machine')
    fireEvent.change(picker()!, { target: { value: 'G55' } })
    await act(async () => {})
    fireEvent.click(layer('grid'))
    await act(async () => {})
    expect(String(layer('grid').checked)).toBe('false')
    expect(picker()).toBeNull()
    fireEvent.click(layer('grid'))
    await act(async () => {})
    expect(String(layer('grid').checked)).toBe('true')
    expect(picker()?.value).toBe('G55')
  })
})

describe('WO-3298 fix 5 (repinned, control-hue): the preview scene uses the document viewport colour', () => {
  it('Control does not repaint its scene or wells from the shell view token, so it matches the other workspaces', async () => {
    const layers = await import('../../ui2/control/previewLayers')
    expect((layers as Record<string, unknown>).usePreviewSceneTheme).toBeUndefined()
    const css = (await import('node:fs')).readFileSync('src/ui2/control/control.css', 'utf8')
    expect(css).toMatch(/--surface-canvas:\s*var\(--vp-canvas\)/)
    expect(css).not.toMatch(/--surface-canvas:\s*var\(--view\)/)
  })
})
