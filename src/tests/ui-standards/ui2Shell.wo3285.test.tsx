// @vitest-environment jsdom
//
// WO-3285 (UI M2 W1-H): the New UI test-drive shell. The frame (app bar, workspace tabs, ribbon,
// Browser and Properties cards, view, strip) is built from the layout rules of spec 5.1; the
// workspace tabs drive today's store actions; theme and scale switch live; the kit gallery
// answers at ?newui=1&gallery=1. Today's panels are stood in for here: the shell hosts them
// unchanged (src/ui2/shell/hosts.tsx), and the Playwright suite in src/tests/ui2-layout/ shows
// them in the real frame.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { KIT_PARTS } from '../../components/kit'
import { LAYOUT, THEMES } from '../../theme/tokens'
import { useCamStore } from '../../store'
import { frameMetrics } from '../../ui2/shell/layout'
import { Ui2Shell } from '../../ui2/shell'
import * as machineModule from '../../ui2/machine/registration'
import * as homeModule from '../../ui2/home/registration'
import { WorkspaceRegistryProvider, createDefaultRegistry } from '../../ui2/registry'

/** The shell as WO-3285 drew it: the shell's own table, no lane's registration (a lane that registers takes over its own slots). */
const renderBareShell = () => render(<WorkspaceRegistryProvider registry={createDefaultRegistry({ modules: { 'home/registration': homeModule, 'machine/registration': machineModule } })}><Ui2Shell /></WorkspaceRegistryProvider>)

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: h } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  const stand = (id: string) => () => h('div', { 'data-testid': id })
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => h('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: ({ suspended }: { suspended: boolean; resetKey: string }) => h('div', { 'data-testid': 'host-viewport', 'data-suspended': suspended }),
    ModelWorkspaceHost: stand('host-model'),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: stand('host-windows'),
    useAppWiring: () => {},
  })
})

/** The kit Select puts its test id on the field; the control an operator changes is the select inside. */
function pickerSelect(testId: string): HTMLSelectElement {
  return within(screen.getByTestId(testId)).getByRole('combobox') as HTMLSelectElement
}

const TAB_ORDER = ['setup', 'design', 'toolpath', 'control']

beforeEach(() => {
  localStorage.clear()
  // M3 B5: the New UI opens its start page once on a first launch; these tests start past it
  localStorage.setItem('liencam.ui2.homeAtStart', '0')
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({ workspace: 'cam', activeModal: null, viewer: { ...useCamStore.getState().viewer, mode: 'setup' } })
})
afterEach(cleanup)

describe('WO-3285 frame metrics (spec 5.1)', () => {
  it('follows the class rules at every target size', () => {
    const at = (w: number, h: number) => frameMetrics(w, h)
    expect(LAYOUT.targets).toHaveLength(6)
    // Compact (under 1280): the Browser is a 44 px rail, Properties 280, search folds; short under 760 tall
    const touch = at(1024, 600)
    expect(touch.sizeClass).toEqual({ width: 'compact', short: true })
    expect(touch).toMatchObject({ browserRailed: true, browserWidth: LAYOUT.compact.rail, propertiesWidth: LAYOUT.compact.properties, searchFolded: true, groupBand: LAYOUT.short.groupBand, strip: LAYOUT.short.strip, groupCaptions: false })
    // Regular: default widths; 720 tall is short, 768 is not
    expect(at(1280, 720)).toMatchObject({ browserRailed: false, browserWidth: 264, propertiesWidth: 316, groupBand: 72, groupCaptions: false })
    expect(at(1366, 768)).toMatchObject({ browserWidth: 264, propertiesWidth: 316, groupBand: 86, strip: 44, groupCaptions: true, searchFolded: false })
    expect(at(1440, 900).sizeClass).toEqual({ width: 'regular', short: false })
    // Wide: Browser 300, Properties 360
    expect(at(1920, 1080)).toMatchObject({ browserWidth: LAYOUT.wide.browser, propertiesWidth: LAYOUT.wide.properties })
    expect(at(2560, 1440).sizeClass.width).toBe('wide')
  })

  it('reads the class after interface scale, so 75 % lays a 1024 x 600 panel out as 1365 x 800', () => {
    const scaled = frameMetrics(1024, 600, 0.75)
    expect(scaled.sizeClass).toEqual({ width: 'regular', short: false })
    expect(scaled.browserRailed).toBe(false)
    // and 1.5 on 2560 x 1440 is the 1707 x 960 regular layout
    expect(frameMetrics(2560, 1440, 1.5).sizeClass.width).toBe('regular')
  })
})

describe('WO-3285 shell frame', () => {
  // Owner 2026-11-08: both modes of Toolpath use Setup/Design's shared shell.
  it.each(['setup', 'toolpath', 'simulation'] as const)('floats the shared panels in %s', mode => {
    useCamStore.setState({ viewer: { ...useCamStore.getState().viewer, mode } })
    renderBareShell()
    const view = screen.getByTestId('ui2-view')
    expect(view.parentElement?.dataset.floating).toBe('true')
    for (const side of ['browser', 'properties']) {
      const slot = screen.getByTestId(`ui2-card-${side}`)
      expect(slot.parentElement).toBe(view.parentElement)
      if (slot.dataset.railed === 'true') expect(screen.getByTestId(`ui2-card-${side}-rail`)).toBeTruthy()
      else {
        expect(screen.getByTestId(`ui2-card-${side}-edge`)).toBeTruthy()
        expect(screen.getByTestId(`ui2-card-${side}-fold`)).toBeTruthy()
      }
    }
  })

  it('draws the five parts of spec 5 around today\'s panels', () => {
    renderBareShell()
    expect(screen.getByTestId('ui2-appbar')).toBeTruthy()
    expect(screen.getByTestId('ui2-ribbon')).toBeTruthy()
    const browser = screen.getByTestId('ui2-card-browser')
    const props = screen.getByTestId('ui2-card-properties')
    expect(within(browser).queryByTestId('host-browser')).toBeNull() // No Classic fallback in an unregistered slot.
    expect(within(props).queryByTestId('host-properties')).toBeNull()
    expect(within(screen.getByTestId('ui2-view')).getByTestId('host-viewport')).toBeTruthy()
    // the console pill is the console (a strip item), so the classic bottom console steps aside
    expect(within(screen.getByTestId('ui2-strip')).getByTestId('ui2-console-pill')).toBeTruthy()
    expect(screen.queryByTestId('host-console')).toBeNull()
    expect(screen.getByTestId('host-windows')).toBeTruthy()
    // the machine pill (a registered status item) is the machine slot; the hosted chip is its fallback
    expect(screen.getByTestId('machine-pill')).toBeTruthy()
  })

  it('lists the four workspace tabs flat, Setup first, each with its number key', () => {
    render(<Ui2Shell />)
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map(t => t.getAttribute('data-testid'))).toEqual(TAB_ORDER.map(id => `ui2-tab-${id}`))
    expect(tabs.map(t => t.getAttribute('data-key'))).toEqual(['1', '2', '3', '4'])
    expect(screen.getByTestId('ui2-tab-setup').getAttribute('aria-selected')).toBe('true')
  })

  it('tabs drive the same store actions as the shipped tab strip', () => {
    render(<Ui2Shell />)
    const state = () => useCamStore.getState()
    fireEvent.click(screen.getByTestId('ui2-tab-toolpath'))
    expect(state().viewer.mode).toBe('toolpath')
    expect(screen.getByTestId('ui2-tab-toolpath').getAttribute('aria-selected')).toBe('true')
    // M3 B7: Simulate is Toolpath's Play mode, entered from the Toolpath strip, so no mode switch
    expect(screen.queryByTestId('ui2-mode-simulate')).toBeNull()
    fireEvent.click(screen.getByTestId('ui2-tab-control'))
    expect(state().workspace).toBe('control')
    expect(screen.getByTestId('host-control')).toBeTruthy()
    expect(screen.getByTestId('ui2-tab-control').getAttribute('aria-selected')).toBe('true')
    // any CAM tab is the way back from Control
    fireEvent.click(screen.getByTestId('ui2-tab-setup'))
    expect(state().workspace).toBe('cam')
    expect(state().viewer.mode).toBe('setup')
    // the Design tab opens on Sketch with no chooser window (M3 B6: the view shows the start prompt)
    fireEvent.click(screen.getByTestId('ui2-tab-design'))
    expect(state().viewer.mode).toBe('sketch')
    expect(state().activeModal).toBeNull()
    // M3-D2: Design is one workspace: no Sketch / Model switch, and no New Model dialog
    expect(screen.queryByTestId('ui2-mode-model')).toBeNull()
    expect(screen.queryByTestId('ui2-mode-sketch')).toBeNull()
    expect(state().workspace).toBe('cam')
  })

  it('number keys 1 to 4 pick a tab, never while typing or with a window open', () => {
    render(<Ui2Shell />)
    fireEvent.keyDown(document.body, { key: '3' })
    expect(useCamStore.getState().viewer.mode).toBe('toolpath')
    // M3 B7: pressed again it stays on Toolpath (Play mode is not a turn of the key)
    fireEvent.keyDown(document.body, { key: '3' })
    expect(useCamStore.getState().viewer.mode).toBe('toolpath')
    const field = document.createElement('input')
    document.body.appendChild(field)
    fireEvent.keyDown(field, { key: '1' })
    expect(useCamStore.getState().viewer.mode).toBe('toolpath')
    field.remove()
    act(() => useCamStore.setState({ activeModal: 'settings' }))
    fireEvent.keyDown(document.body, { key: '1' })
    expect(useCamStore.getState().viewer.mode).toBe('toolpath')
  })

  it('shows each workspace\'s own ribbon group with the real actions', () => {
    renderBareShell()
    fireEvent.click(screen.getByTestId('ui2-ribbon-new-setup'))
    expect(useCamStore.getState().activeModal).toBe('new-setup')
    act(() => useCamStore.setState({ activeModal: null }))
    fireEvent.click(screen.getByTestId('ui2-tab-toolpath'))
    expect(screen.queryByTestId('ui2-ribbon-new-setup')).toBeNull()
    fireEvent.click(screen.getByTestId('ui2-ribbon-new-operation'))
    expect(useCamStore.getState().activeModal).toBe('new-operation')
    act(() => useCamStore.setState({ activeModal: null }))
    fireEvent.click(screen.getByTestId('ui2-ribbon-post'))
    expect(useCamStore.getState().activeModal).toBe('post-process')
  })

  it('opens libraries and settings as windows from the app bar, not as tabs', () => {
    render(<Ui2Shell />)
    const bar = screen.getByTestId('ui2-appbar')
    fireEvent.click(within(bar).getByTestId('ui2-open-tool-library'))
    expect(useCamStore.getState().activeModal).toBe('tool-library')
    fireEvent.click(within(bar).getByTestId('ui2-open-settings'))
    expect(useCamStore.getState().activeModal).toBe('settings')
  })

  it('the Show card flips the viewer flags the viewport already reads', () => {
    render(<Ui2Shell />)
    const card = screen.getByTestId('ui2-showcard')
    fireEvent.click(within(card).getByRole('button', { expanded: false }))
    const before = useCamStore.getState().viewer.showGrid
    fireEvent.click(within(card).getByRole('checkbox', { name: /Grid/ }))
    expect(useCamStore.getState().viewer.showGrid).toBe(!before)
  })

  it('the View cube asks the viewport camera for the picked view', () => {
    const setCameraView = vi.fn()
    Object.assign(window, { __cncViewport: { setCameraView } })
    render(<Ui2Shell />)
    fireEvent.click(within(screen.getByTestId('ui2-viewcube')).getByRole('button', { name: /^Front$/ }))
    expect(setCameraView).toHaveBeenCalledWith('front')
    Reflect.deleteProperty(window, '__cncViewport')
  })
})

describe('WO-3285 themes and scale', () => {
  it('switches theme live and keeps it for the next load', () => {
    window.history.replaceState(null, '', '/?newui=1&dev=1')
    const { unmount } = render(<Ui2Shell />)
    const root = screen.getByTestId('ui2-shell')
    expect(root.hasAttribute('data-ui2')).toBe(true)
    expect(root.getAttribute('data-ui2-theme')).toBe('dark')
    const select = pickerSelect('ui2-theme-select')
    expect([...select.options].map(o => o.value)).toEqual(Object.keys(THEMES))
    fireEvent.change(select, { target: { value: 'light' } })
    expect(root.getAttribute('data-ui2-theme')).toBe('light')
    fireEvent.change(select, { target: { value: 'amber' } })
    expect(root.getAttribute('data-ui2-theme')).toBe('amber')
    unmount()
    render(<Ui2Shell />)
    expect(screen.getByTestId('ui2-shell').getAttribute('data-ui2-theme')).toBe('amber')
  })

  it('ignores a stored theme or scale it does not know', () => {
    localStorage.setItem('liencam.ui2.theme', 'neon')
    localStorage.setItem('liencam.ui2.scale', '7')
    render(<Ui2Shell />)
    const root = screen.getByTestId('ui2-shell')
    expect(root.getAttribute('data-ui2-theme')).toBe('dark')
    expect(root.style.getPropertyValue('--ui2-scale')).toBe('1')
  })

  it('scales every size together from 75 % to 150 % and Auto', () => {
    window.history.replaceState(null, '', '/?newui=1&dev=1')
    render(<Ui2Shell />)
    const root = screen.getByTestId('ui2-shell')
    const select = pickerSelect('ui2-scale-select')
    expect([...select.options].map(o => o.value)).toEqual(['auto', '0.75', '0.8', '0.9', '1', '1.25', '1.5'])
    fireEvent.change(select, { target: { value: '0.75' } })
    expect(root.style.getPropertyValue('--ui2-scale')).toBe('0.75')
    fireEvent.change(select, { target: { value: '1.5' } })
    expect(root.style.getPropertyValue('--ui2-scale')).toBe('1.5')
    fireEvent.change(select, { target: { value: 'auto' } })
    expect(root.style.getPropertyValue('--ui2-scale')).toBe('1')
  })
})

describe('WO-3285 kit gallery route', () => {
  it('shows one section for every kit part at ?newui=1&gallery=1', () => {
    window.history.replaceState(null, '', '/?newui=1&gallery=1')
    render(<Ui2Shell />)
    const gallery = screen.getByTestId('ui2-gallery')
    for (const part of KIT_PARTS) expect(within(gallery).getByTestId(`ui2-gallery-part-${part}`)).toBeTruthy()
    expect(screen.queryByTestId('ui2-card-browser')).toBeNull()
    // the gallery wears the same theme switch, so every theme can be looked at
    fireEvent.change(pickerSelect('ui2-theme-select'), { target: { value: 'light' } })
    expect(screen.getByTestId('ui2-shell').getAttribute('data-ui2-theme')).toBe('light')
  })
})
