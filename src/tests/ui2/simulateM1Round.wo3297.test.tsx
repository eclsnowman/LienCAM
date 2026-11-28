// @vitest-environment jsdom
//
// WO-3297 (ruling round): what the Simulate screen still differed in against its approved picture:
// Min. remaining from the deviation check, the Show card with headings and the tool and fixture
// rows, the View cube with labelled faces and a style button, the view toolbar, the document theme
// that the 3D view paints from, and the viewport's tool-part and fixture visibility.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import type { DeviationCell } from '../../lib/simulation/deviationComparison'
import { publishDeviationState, resetDeviationController } from '../../components/simulation/deviationController'
import { resetSimController } from '../../components/simulation/simController'
import { SimulationCard } from '../../ui2/simulate/SimulationCard'
import { Ui2Shell } from '../../ui2/shell'
import { CNCViewport } from '../../lib/viewport/CNCViewport'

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

// a module the change adds is loaded inside its own tests, so a run before the change fails at an assertion, not at an import
const later = <T,>(path: string): Promise<T> => import(/* @vite-ignore */ path) as Promise<T>

const cell = (upperMm: number | null, targetZ: number | null): DeviationCell => ({
  x: 0, y: 0, width: 1, height: 1, stockZ: 0, targetZ, upperMm, lowerMm: null, kind: 'match',
})

beforeEach(() => {
  resetSimController()
  resetDeviationController()
  localStorage.clear()
  useCamStore.setState({ workspace: 'cam', viewer: { ...useCamStore.getState().viewer, mode: 'simulation', showToolFlutes: true, showToolBody: true, showFixtures: true, showGrid: true, hiddenToolpathRoles: [] } })
})
afterEach(() => { cleanup(); resetDeviationController(); Reflect.deleteProperty(window, '__cncViewport') })

describe('WO-3297 Min. remaining', () => {
  it('is the least stock left above the part over the cells that have both a target and a bound', async () => {
    const { minRemainingMm } = await import('../../lib/simulation/deviationComparison')
    expect(minRemainingMm({ cells: [cell(0.8, 1), cell(0.3, 1), cell(-0.2, null), cell(null, 1)] })).toBe(0.3)
    expect(minRemainingMm({ cells: [cell(-0.05, 1), cell(0.4, 1)] })).toBe(-0.05)
    expect(minRemainingMm({ cells: [cell(1, null), cell(null, 1)] })).toBeNull()
    expect(minRemainingMm({ cells: [] })).toBeNull()
  })

  it('shows a dash until a check has run, then the value in the display units', () => {
    render(<SimulationCard />)
    expect(screen.getByTestId('sim-min-remaining').textContent).toBe('–')
    act(() => publishDeviationState({ minRemainingMm: 0.3 }))
    expect(screen.getByTestId('sim-min-remaining').textContent).toMatch(/^0\.3/)
    expect(screen.getByTestId('sim-min-remaining').textContent).toMatch(/mm$/)
  })
})

describe('WO-3297 the Show card in Simulate', () => {
  const open = () => render(<Ui2Shell />)

  it('opens with its headings, the tool rows and the move count, and lists nothing twice', () => {
    open()
    const card = screen.getByTestId('ui2-showcard')
    expect(card.getAttribute('data-open')).toBe('true')
    expect(within(card).getByText('In the view')).toBeTruthy()
    expect(within(card).getByRole('checkbox', { name: 'Tool flutes' })).toBeTruthy()
    expect(within(card).getByRole('checkbox', { name: 'Shank and holder' })).toBeTruthy()
    const labels = within(card).getAllByRole('checkbox').map(el => el.closest('label')?.textContent)
    expect(new Set(labels).size).toBe(labels.length)
    expect(labels).not.toContain('Grid')
  })

  it('the tool rows flip the viewer flags the viewport reads', () => {
    open()
    const card = screen.getByTestId('ui2-showcard')
    fireEvent.click(within(card).getByRole('checkbox', { name: 'Tool flutes' }))
    expect(useCamStore.getState().viewer.showToolFlutes).toBe(false)
    fireEvent.click(within(card).getByRole('checkbox', { name: 'Shank and holder' }))
    expect(useCamStore.getState().viewer.showToolBody).toBe(false)
  })

  it('a Fixtures row exists only when a part is marked as workholding', () => {
    open()
    expect(within(screen.getByTestId('ui2-showcard')).queryByRole('checkbox', { name: 'Fixtures' })).toBeNull()
    cleanup()
    const project = useCamStore.getState().project
    const geometry = [{ id: 'vise', name: 'vise', format: 'stl', workholding: true } as never]
    useCamStore.setState({ project: { ...project, geometry } })
    open()
    expect(within(screen.getByTestId('ui2-showcard')).getByRole('checkbox', { name: 'Fixtures' })).toBeTruthy()
    useCamStore.setState({ project })
  })

  it('is closed in the other workspaces, as before', () => {
    useCamStore.setState({ viewer: { ...useCamStore.getState().viewer, mode: 'setup' } })
    open()
    expect(screen.getByTestId('ui2-showcard').getAttribute('data-open')).toBe('false')
  })
})

describe('WO-3297 the View cube and the view toolbar', () => {
  it('draws the face words on the cube, and keeps every view in its right-click menu (M3: no style button)', () => {
    const setCameraView = vi.fn()
    Object.assign(window, { __cncViewport: { setCameraView } })
    render(<Ui2Shell />)
    const cube = screen.getByTestId('ui2-viewcube')
    expect(cube.querySelectorAll('.kit-viewcube-facelabel')).toHaveLength(6)
    expect(cube.querySelector('.kit-viewcube-key')).toBeNull()
    expect(within(cube).queryByRole('button', { name: 'View style' })).toBeNull()
    fireEvent.contextMenu(cube)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back' }))
    expect(setCameraView).toHaveBeenCalledWith('back')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('has fit, iso and toolpath buttons that act on the viewport, and no show toggles (M3: those are the Show card)', async () => {
    const { ViewToolbar } = await later<typeof import('../../ui2/view/ViewToolbar')>('../../ui2/view/ViewToolbar')
    const fitAll = vi.fn(), setCameraView = vi.fn(), fitToolpath = vi.fn(() => true)
    Object.assign(window, { __cncViewport: { fitAll, setCameraView, fitToolpath } })
    render(<ViewToolbar />)
    fireEvent.click(screen.getByTestId('ui2-vtool-fit'))
    expect(fitAll).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('ui2-vtool-iso'))
    expect(setCameraView).toHaveBeenCalledWith('iso')
    fireEvent.click(screen.getByTestId('ui2-vtool-toolpath'))
    expect(fitToolpath).toHaveBeenCalledTimes(1)
    for (const id of ['stock', 'grid', 'model']) expect(screen.queryByTestId(`ui2-vtool-${id}`)).toBeNull()
  })
})

describe('WO-3297 the document theme the 3D view paints from', () => {
  afterEach(() => { document.documentElement.removeAttribute('data-theme'); document.documentElement.removeAttribute('data-color-mode') })

  it('follows the shell theme while the New UI is mounted and hands the attributes back', async () => {
    const { useDocumentTheme } = await later<typeof import('../../ui2/shell/documentTheme')>('../../ui2/shell/documentTheme')
    function Probe({ theme }: { theme: string }) { useDocumentTheme(theme); return null }
    document.documentElement.setAttribute('data-theme', 'amber')
    const view = render(<Probe theme="light" />)
    expect(document.documentElement.getAttribute('data-color-mode')).toBe('light')
    expect(document.documentElement.getAttribute('data-theme')).toBeNull()
    view.rerender(<Probe theme="amber" />)
    expect(document.documentElement.getAttribute('data-theme')).toBe('amber')
    expect(document.documentElement.getAttribute('data-color-mode')).toBeNull()
    view.rerender(<Probe theme="dark" />)
    expect(document.documentElement.getAttribute('data-theme')).toBeNull()
    view.unmount()
    expect(document.documentElement.getAttribute('data-theme')).toBe('amber')
    expect(document.documentElement.getAttribute('data-color-mode')).toBeNull()
  })
})

describe('WO-3297 the viewport hides tool parts and fixtures on request', () => {
  const part = (kind: 'flutes' | 'body') => { const m = new THREE.Mesh(); m.userData.toolPart = kind; return m }

  it('hides the flutes and the shank and holder separately', () => {
    const vp = Object.create(CNCViewport.prototype) as Record<string, unknown> & CNCViewport
    const group = new THREE.Group()
    const [flutes, body, other] = [part('flutes'), part('body'), new THREE.Mesh()]
    group.add(flutes, body, other)
    Reflect.set(vp, 'toolMarkerGroup', group)
    vp.setToolPartsVisible(false, true)
    expect([flutes.visible, body.visible, other.visible]).toEqual([false, true, true])
    vp.setToolPartsVisible(true, false)
    expect([flutes.visible, body.visible, other.visible]).toEqual([true, false, true])
  })

  it('hides only the parts marked as workholding and leaves the rest drawn', () => {
    const vp = Object.create(CNCViewport.prototype) as Record<string, unknown> & CNCViewport
    const vise = new THREE.Group(), plate = new THREE.Group()
    Reflect.set(vp, 'partGroups', new Map([['vise', vise], ['plate', plate]]))
    Reflect.set(vp, 'isPartWorkholding', (id: string) => id === 'vise')
    vp.setFixturesVisible(false)
    expect([vise.visible, plate.visible]).toEqual([false, true])
    vp.setFixturesVisible(true)
    expect([vise.visible, plate.visible]).toEqual([true, true])
  })
})
