// @vitest-environment jsdom
// WO-3399 (port of the ui/m2 review fix): drawn toolpaths follow a live theme switch. The move-role colours
// were a module-scope snapshot taken when the viewport code loaded, so after a live switch from
// the dark to the light theme the pale canvas kept the dark theme's neon role colours (before:
// the ui/m2 PR 382 capture before-light.png). Each role now resolves in the
// current theme, and a theme change repaints the lines already drawn.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'

// A browser flattens var() chains in getComputedStyle; jsdom keeps the var() text. Flatten one
// level here, as a browser does.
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

const { CNCViewport } = await import('../../lib/viewport/CNCViewport')
const { MOVES } = await import('../../theme/tokens')

const html = () => document.documentElement
const hue = (id: string, mode: 'dark' | 'light') => MOVES.find(m => m.id === id)![mode]
const moves = [
  { type: 'rapid', x: 0, y: 0, z: 5 }, { type: 'feed', x: 0, y: 0, z: -1 }, { type: 'feed', x: 10, y: 0, z: -1 }, { type: 'rapid', x: 10, y: 0, z: 5 },
]

function viewport() {
  const vp = Object.create(CNCViewport.prototype) as Record<string, unknown>
  const group = new THREE.Group()
  vp.toolpathGroup = group
  vp.refreshThemeColors = () => {}
  vp.lastSeenThemeAttr = `${html().getAttribute('data-theme') ?? ''}|${html().getAttribute('data-color-mode') ?? ''}`
  const roleMap = new Map<string, THREE.Object3D>()
  const draw = () => (vp.buildToolpathRoleObjects as (m: unknown[], o: unknown) => void).call(vp, moves, { targetGroup: group, roleMap })
  const sync = () => (vp.syncThemeIfChanged as () => void).call(vp)
  // each role's drawn body, read through the role map the viewport keeps (not through the tag the fix adds)
  const colours = () => {
    const out: Record<string, string> = {}
    for (const [role, object] of roleMap) {
      object.traverse(o => {
        const m = (o as THREE.LineSegments).material as THREE.LineBasicMaterial | undefined
        if (m?.color && !(role in out)) out[role] = '#' + m.color.getHexString()
      })
    }
    return out
  }
  return { draw, sync, colours, group }
}

beforeAll(() => {
  const style = document.createElement('style')
  style.textContent = readFileSync('src/theme/tokens.css', 'utf8')
  document.head.appendChild(style)
})
beforeEach(() => { html().removeAttribute('data-color-mode'); html().removeAttribute('data-theme') })

describe('toolpath colours follow the theme', () => {
  it('lines drawn in the dark theme repaint in the light theme on a live switch, and back', () => {
    const vp = viewport()
    vp.draw()
    expect(vp.colours().rapid).toBe(hue('rapid', 'dark'))
    html().setAttribute('data-color-mode', 'light')
    vp.sync()
    expect(vp.colours().rapid).toBe(hue('rapid', 'light'))
    expect(vp.colours().cut ?? vp.colours().plunge).toBe(vp.colours().cut ? hue('cut', 'light') : hue('plunge', 'light'))
    html().removeAttribute('data-color-mode')
    vp.sync()
    expect(vp.colours().rapid).toBe(hue('rapid', 'dark'))
  })

  it('lines first drawn after a switch take the current theme', () => {
    html().setAttribute('data-color-mode', 'light')
    const vp = viewport()
    vp.draw()
    expect(vp.colours().rapid).toBe(hue('rapid', 'light'))
  })
})
