// WO-3275 (UI M2 Wave 0): the New UI token source. src/theme/tokens.ts carries the M1 design
// tokens unchanged (compared with the M1 study's tokens.mjs, copied whole into this order's
// evidence), every theme fills every role, every theme passes the contrast floor
// (tools/ui-contrast.mjs), and the emitted CSS lives only under the New UI root, so the shipped
// theme (tokens.css, [data-theme] on <html>) cannot change.
import { describe, expect, it } from 'vitest'
import * as tokens from '../../theme/tokens'

interface M1Tokens {
  THEMES: unknown
  STOP: unknown
  TOOL_BODY: unknown
  SCALE: unknown
  MOVES: [string, string, string, string, boolean?][]
  LAYOUT: { targets: [number, number, string][] } & Record<string, unknown>
}
interface ContrastTool {
  checkThemes(themes: unknown, stop: unknown): { rows: unknown[]; failures: unknown[] }
}
const m1 = (await import(/* @vite-ignore */ new URL('../fixtures/WO-3275/m1-tokens.reference.mjs', import.meta.url).href)) as M1Tokens
const { checkThemes } = (await import(/* @vite-ignore */ new URL('../../../tools/ui-contrast.mjs', import.meta.url).href)) as ContrastTool

describe('WO-3275 tokens.ts', () => {
  it('ports the M1 themes, safety token, tool body and scales unchanged', () => {
    // Owner 2026-11-11 chose the round-2 Control button roles; owner 2026-11-18 brought back the
    // user-picked macro colours (macroGreen/Amber/Red/Cyan). Existing M1 roles stay pinned.
    const originalRoles = Object.fromEntries(tokens.UI2_THEME_IDS.map(id => [id,
      Object.fromEntries(Object.entries(tokens.THEMES[id]).filter(([role]) => !role.startsWith('controlButton') && !role.startsWith('macro'))),
    ]))
    expect(originalRoles).toEqual(m1.THEMES)
    // Owner 2026-11-18 (card C2): "Use #d7191c everywhere". The stop red left M1's #e5484d; text on it is white.
    expect(m1.STOP).toEqual({ stop: '#e5484d', onStop: '#13161b' })
    expect(tokens.STOP).toEqual({ stop: '#d7191c', onStop: '#ffffff' })
    expect(tokens.TOOL_BODY).toEqual(m1.TOOL_BODY)
    expect(tokens.SCALE).toEqual(m1.SCALE)
  })

  it('ports the move colours and the window size classes unchanged', () => {
    // G20 (#1198, the owner approved on his card 11-14 19:52Z): links, wall follow and lead-in/out
    // took new hues so each move role reads apart in the Toolpath view. Every other M1 move
    // colour stays pinned. P4-42 (light theme only, owner's card 11-22): lead-in/out #6624a8 -> #7f40c4
    // (it sat 0.3 L / 23 degrees from plunge; #693cc3 came 18 degrees from fast traverse, roleHueSeparation) and stepover #16693a -> #196637 (7.4 L from wall follow),
    // so lightModeContrast WO-1254 separates every toolpath role.
    const g20: Record<string, [string, string]> = { fast: ['#695cff', '#2d28bd'], wall: ['#61e236', '#2c8217'], lead: ['#b870ff', '#7f40c4'], stepover: ['#44ff88', '#196637'] }
    const moves = m1.MOVES.map(([id, label, dark, light, dashed]) => ({ id, label, dark: g20[id]?.[0] ?? dark, light: g20[id]?.[1] ?? light, ...(dashed ? { dashed } : {}) }))
    expect(tokens.MOVES).toEqual(moves)
    const { targets, ...rest } = m1.LAYOUT
    const { targets: ours, ...ourRest } = tokens.LAYOUT
    expect(ourRest).toEqual(rest)
    expect(ours.map(t => [t.width, t.height, t.name])).toEqual(targets)
  })

  it('fills every role in every theme', () => {
    expect(tokens.UI2_THEME_IDS).toEqual(['dark', 'amber', 'light'])
    const roles = Object.keys(tokens.THEMES.dark).sort()
    for (const id of tokens.UI2_THEME_IDS) expect(Object.keys(tokens.THEMES[id]).sort()).toEqual(roles)
  })

  it('passes the contrast floor in every theme', () => {
    const { rows, failures } = checkThemes(tokens.THEMES, tokens.STOP)
    expect(rows.length).toBeGreaterThan(60)
    expect(failures).toEqual([])
  })

  it('emits custom properties only under the New UI root', () => {
    const css = tokens.tokenCss()
    const selectors = [...css.matchAll(/^([^{]+)\{/gm)].map(m => m[1])
    expect(selectors).toEqual([
      '[data-ui2]',
      '[data-ui2][data-ui2-theme=dark]',
      '[data-ui2][data-ui2-theme=amber]',
      '[data-ui2][data-ui2-theme=light]',
      '[data-ui2][data-ui2-theme=light]',
    ])
    expect(css).not.toMatch(/:root|\[data-theme/)
    expect(css).toContain('--stop:#d7191c') // owner ruling C2, 2026-11-18
    expect(css).toContain('--acc-soft:#1f3550')
    expect(css).toContain('--ic-acc-fill2:#4792e1')
    expect(css).toContain('--m-top:#c3cbd4')
    expect(css).toContain('--tool-flutes:#33cc44')
  })

  it('keeps the safety token out of every theme', () => {
    for (const id of tokens.UI2_THEME_IDS) {
      expect(Object.keys(tokens.THEMES[id])).not.toContain('stop')
      expect(tokens.tokenCss().split('\n').filter(l => l.includes(`=${id}]`)).join('')).not.toContain('--stop')
    }
  })

  it('classes window sizes per spec 5.1', () => {
    expect(tokens.sizeClassFor(1024, 600)).toEqual({ width: 'compact', short: true })
    expect(tokens.sizeClassFor(1440, 900)).toEqual({ width: 'regular', short: false })
    expect(tokens.sizeClassFor(1920, 1080)).toEqual({ width: 'wide', short: false })
  })
})
