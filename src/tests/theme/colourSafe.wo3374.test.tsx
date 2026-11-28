// @vitest-environment jsdom
// WO-3374: a colour-blind safe palette. Settings > Appearance has the switch; turning it on changes
// the toolpath, simulation and status colours at once, in every theme. Under simulated protanopia,
// deuteranopia and tritanopia every pair of meanings stays distinguishable (measured here, numbers
// in src/tests/evidence/WO-3374/measurements.json). With the switch off every colour is today's.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { closestPair, contrast } from '../support/colourVision'

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: h } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  const stand = (id: string) => () => h('div', { 'data-testid': id })
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => h('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: () => h('div', { 'data-testid': 'host-viewport' }),
    ModelWorkspaceHost: stand('host-model'), ControlWorkspaceHost: stand('host-control'), WindowHosts: stand('host-windows'),
    useAppWiring: () => {},
  })
})

// A browser flattens var() chains in getComputedStyle; jsdom keeps the var() text, so the bridge
// would fall back to its built-in (dark, default) map. Flatten one level here, as a browser does.
vi.mock('../../theme/viewportColors', async (original) => {
  const real = await original<typeof import('../../theme/viewportColors')>()
  const { typedMock } = await import('../support/typedMock')
  const read = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const flat = (name: string) => {
    let value = read(name)
    const chained = /^var\((--[\w-]+)\)$/.exec(value)
    if (chained) value = read(chained[1])
    return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : real.asHex(name)
  }
  return typedMock<typeof import('../../theme/viewportColors')>({ ...real, asHex: flat, asNumber: (name: string) => parseInt(flat(name).slice(1), 16) })
})

const { useCamStore } = await import('../../store')

const { SettingsWindow } = await import('../../ui2/settings/SettingsWindow')
const { tokenCss, THEMES, MOVES } = await import('../../theme/tokens')
const { COLOUR_SAFE_DEVIATION, COLOUR_SAFE_FLOOR, COLOUR_SAFE_MOVES, COLOUR_SAFE_STATUS, colourSafeCss } = await import('../../theme/colourSafe')
const { DEVIATION_COLORS, createDeviationOverlay } = await import('../../lib/viewport/deviationOverlay')
const { CNCViewport } = await import('../../lib/viewport/CNCViewport')

// The backgrounds each colour is drawn on (tokens.css --vp-canvas, --vp-sim-mesh; tokens.ts panels).
const CANVAS = { dark: ['#0d1117', '#111418'], light: ['#edf2f9', '#f8f3ea'] }
const SIM_STOCK = { stockDark: '#3a7ab0', stockLight: '#4f83b2' }

const html = () => document.documentElement
function box(testId: string): HTMLElement {
  const field = screen.queryByTestId(testId)
  expect(field, `${testId} is drawn`).not.toBeNull()
  return within(field as HTMLElement).getByRole('checkbox')
}
const rootVar = (name: string) => getComputedStyle(html()).getPropertyValue(name).trim().toLowerCase()
function ui2Root(theme: string): HTMLElement {
  const el = document.createElement('div')
  el.setAttribute('data-ui2', '')
  el.setAttribute('data-ui2-theme', theme)
  document.body.appendChild(el)
  return el
}
const ui2Var = (el: HTMLElement, name: string) => getComputedStyle(el).getPropertyValue(name).trim().toLowerCase()

function openAppearance(): void {

  useCamStore.setState({ activeModal: 'settings' })
  render(<SettingsWindow />)
  const nav = screen.getByTestId('settings2-window').querySelector('.kit-window-nav')
  const page = [...(nav?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Appearance')
  expect(page).toBeDefined()
  fireEvent.click(page as HTMLElement)
}

beforeAll(() => {
  const app = document.createElement('style')
  // what the app carries: tokens.css, and the New UI root's token and palette styles (Ui2Root.tsx)
  app.textContent = readFileSync('src/theme/tokens.css', 'utf8') + '\n' + tokenCss() + '\n' + colourSafeCss()
  document.head.appendChild(app)
})
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  html().removeAttribute('data-palette')
  html().removeAttribute('data-color-mode')
})
afterEach(() => { cleanup(); document.querySelectorAll('[data-ui2]').forEach(n => n.remove()) })

describe('the palette is measured', () => {
  const moves = (p: typeof COLOUR_SAFE_MOVES.dark) => ({ ...p })
  it('every pair of toolpath move colours stays apart under every simulated colour blindness, on both canvases', () => {
    for (const theme of ['dark', 'light'] as const) {
      const pair = closestPair(moves(COLOUR_SAFE_MOVES[theme]))
      expect(pair.deltaE, `${theme}: ${pair.a} vs ${pair.b} under ${pair.vision}`).toBeGreaterThanOrEqual(COLOUR_SAFE_FLOOR)
      for (const colour of Object.values(COLOUR_SAFE_MOVES[theme]))
        for (const canvas of CANVAS[theme]) expect(contrast(colour, canvas), `${colour} on ${canvas}`).toBeGreaterThanOrEqual(theme === 'dark' ? 4.5 : 3)
    }
  })
  it('the deviation colours stay apart from each other and from the simulated stock', () => {
    const pair = closestPair({ ...COLOUR_SAFE_DEVIATION }, SIM_STOCK)
    expect(pair.deltaE, `${pair.a} vs ${pair.b} under ${pair.vision}`).toBeGreaterThanOrEqual(COLOUR_SAFE_FLOOR)
  })
  it('ok, warn and err stay apart from each other and from the accent, and readable, in each theme', () => {
    for (const theme of ['dark', 'amber', 'light'] as const) {
      const pair = closestPair({ ...COLOUR_SAFE_STATUS[theme] }, { accent: THEMES[theme].acc })
      expect(pair.deltaE, `${theme}: ${pair.a} vs ${pair.b} under ${pair.vision}`).toBeGreaterThanOrEqual(COLOUR_SAFE_FLOOR)
      for (const colour of Object.values(COLOUR_SAFE_STATUS[theme]))
        for (const ground of [THEMES[theme].panel, THEMES[theme].app]) expect(contrast(colour, ground), `${colour} on ${ground}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('the Settings switch', () => {
  it('turns the palette on for the toolpath, simulation and status colours at once, in every theme, and off again', () => {
    openAppearance()
    expect((box('settings2-colour-safe') as HTMLInputElement).checked).toBe(false)
    const roots = { dark: ui2Root('dark'), amber: ui2Root('amber'), light: ui2Root('light') }
    fireEvent.click(box('settings2-colour-safe'))
    expect((box('settings2-colour-safe') as HTMLInputElement).checked).toBe(true)
    expect(html().getAttribute('data-palette')).toBe('colour-safe')
    expect(localStorage.getItem('liencam.ui2.colourSafe')).toBe('1')
    // toolpath hues of the 3D view, dark and light canvas
    expect(rootVar('--hue-cut')).toBe(COLOUR_SAFE_MOVES.dark.cut)
    expect(rootVar('--hue-lead-out')).toBe(COLOUR_SAFE_MOVES.dark.lead)
    html().setAttribute('data-color-mode', 'light')
    expect(rootVar('--hue-cut')).toBe(COLOUR_SAFE_MOVES.light.cut)
    expect(rootVar('--hue-helix')).toBe(COLOUR_SAFE_MOVES.light.ramp)
    // the New UI's status colours and move swatches, each theme
    for (const theme of ['dark', 'amber', 'light'] as const) {
      expect(ui2Var(roots[theme], '--ok')).toBe(COLOUR_SAFE_STATUS[theme].ok)
      expect(ui2Var(roots[theme], '--warn')).toBe(COLOUR_SAFE_STATUS[theme].warn)
      expect(ui2Var(roots[theme], '--err')).toBe(COLOUR_SAFE_STATUS[theme].err)
      expect(ui2Var(roots[theme], '--mv-cut')).toBe(theme === 'light' ? COLOUR_SAFE_MOVES.light.cut : COLOUR_SAFE_MOVES.dark.cut)
    }
    // off again: today's colours
    fireEvent.click(box('settings2-colour-safe'))
    expect(html().hasAttribute('data-palette')).toBe(false)
    expect(localStorage.getItem('liencam.ui2.colourSafe')).toBe('0')
    expect(rootVar('--hue-cut')).toBe('#044e5c')
    expect(ui2Var(roots.dark, '--ok')).toBe(THEMES.dark.ok)
  })

  it('the 3D view repaints drawn toolpaths and the deviation overlay in the palette, and back', () => {
    openAppearance()
    const vp = Object.create(CNCViewport.prototype) as Record<string, unknown>
    const group = new THREE.Group()
    const moves = [
      { type: 'rapid', x: 0, y: 0, z: 5 }, { type: 'feed', x: 0, y: 0, z: -1 }, { type: 'feed', x: 10, y: 0, z: -1 }, { type: 'rapid', x: 10, y: 0, z: 5 },
    ]
    ;(vp.buildToolpathRoleObjects as (m: unknown[], o: unknown) => void).call(vp, moves, { targetGroup: group, roleMap: new Map() })
    vp.toolpathGroup = group
    vp.refreshThemeColors = () => {}
    vp.lastSeenThemeAttr = '||'
    const colours = () => {
      const out: string[] = []
      group.traverse(o => { const m = (o as THREE.LineSegments).material as THREE.LineBasicMaterial | undefined; if (m?.color) out.push('#' + m.color.getHexString()) })
      return [...new Set(out)].sort()
    }
    const shipped = colours()
    expect(shipped.length).toBeGreaterThan(1)
    for (const c of shipped) expect(MOVES.map(m => m.dark)).toContain(c)
    const cell = { x: 0, y: 0, width: 1, height: 1, stockZ: 0, targetZ: 0, upperMm: null, lowerMm: null, kind: 'match' as const }
    const overlay = () => '#' + new THREE.Color().fromArray((createDeviationOverlay({ cells: [cell] } as never, 1, 1).geometry.getAttribute('color').array as Float32Array)).getHexString()
    expect(overlay()).toBe(DEVIATION_COLORS.match)

    fireEvent.click(box('settings2-colour-safe'))
    ;(vp.syncThemeIfChanged as () => void).call(vp)
    const safe = colours()
    expect(safe.length).toBe(shipped.length)
    for (const c of safe) expect(Object.values(COLOUR_SAFE_MOVES.dark)).toContain(c)
    expect(overlay()).toBe(COLOUR_SAFE_DEVIATION.match)

    fireEvent.click(box('settings2-colour-safe'))
    ;(vp.syncThemeIfChanged as () => void).call(vp)
    expect(colours()).toEqual(shipped)
    expect(overlay()).toBe(DEVIATION_COLORS.match)
  })
})

describe('off means today', () => {
  it('nothing changes while the switch is off', () => {
    openAppearance()
    expect(html().hasAttribute('data-palette')).toBe(false)
    expect(rootVar('--hue-cut')).toBe('#00e5ff')
    expect(rootVar('--hue-finish')).toBe('#ff85a8')
    const dark = ui2Root('dark')
    expect([ui2Var(dark, '--ok'), ui2Var(dark, '--warn'), ui2Var(dark, '--err')]).toEqual(['#4cbf6e', '#e0a63a', '#e5605a'])
    expect({ ...DEVIATION_COLORS }).toEqual({ gouge: '#ff1a4b', residual: '#ff7a00', match: '#00e000', 'possible-residual': '#f2e600', unknown: '#9e9e9e' })
  })
  it('the shipped colours are why: two meanings merge under deuteranopia', () => {
    const shipped = Object.fromEntries(MOVES.map(m => [m.id, m.dark]))
    expect(closestPair(shipped).deltaE).toBeLessThan(COLOUR_SAFE_FLOOR)
  })
})
