// The owner 11-14 (Full Suite Adaptive, Top view): links, lead-ins and wall follow read as cuts.
// Cause: their hues sat 20-31 degrees from cut cyan (link #5ea0ff, wall follow #00d0a0), too close
// to tell apart on dense thin lines. Each now sits clearly apart from Cut, from every other move
// role and from the axis colours (no scene colour reuses a toolpath colour), in both themes.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MOVES, VIEWPORT_FIXED } from '../../theme/tokens'

function hue(hex: string): number {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  if (d === 0) return 0
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}
const apart = (a: string, b: string) => { const d = Math.abs(hue(a) - hue(b)) % 360; return Math.round(Math.min(d, 360 - d)) }
const css = readFileSync('src/theme/tokens.css', 'utf8')
const lightAxis = (axis: string) => [...css.matchAll(new RegExp(`--vp-axis-${axis}: (#[0-9a-f]{6});`, 'g'))].at(-1)![1]
const AXES = {
  dark: { 'axisX': VIEWPORT_FIXED.axisX, 'axisY': VIEWPORT_FIXED.axisY, 'axisZ': VIEWPORT_FIXED.axisZ },
  light: { 'axisX': lightAxis('x'), 'axisY': lightAxis('y'), 'axisZ': lightAxis('z') },
}
const READ_APART = ['fast', 'wall', 'lead'] as const  // link, wall follow, lead-in/out

describe('Toolpath view: links, wall follow and lead-ins read apart', () => {
  for (const theme of ['dark', 'light'] as const) {
    it(`${theme}: 40 degrees of hue from cut; 25 from every other role and from the axes`, () => {
      const colour = (id: string) => MOVES.find(m => m.id === id)![theme]
      const too: string[] = []
      for (const id of READ_APART) {
        if (apart(colour('cut'), colour(id)) < 40) too.push(`${id}/cut ${apart(colour('cut'), colour(id))}`)
        for (const other of MOVES) if (other.id !== id && other.id !== 'cut' && apart(colour(id), other[theme]) < 25) too.push(`${id}/${other.id} ${apart(colour(id), other[theme])}`)
        for (const [axis, hex] of Object.entries(AXES[theme])) if (apart(colour(id), hex) < 25) too.push(`${id}/${axis} ${apart(colour(id), hex)}`)
      }
      expect([...new Set(too.map(t => t.split(' ')[0].split('/').sort().join('/') + ' ' + t.split(' ')[1]))]).toEqual([])
    })
  }
})
