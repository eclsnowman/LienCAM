// WO-3385 (design wave W2c): wide screens and nearness, spec v1.1 sections 4, 5.1 and 5.2.
//   - Auto interface scale lives with the size tokens: a 4K window at 100 % system scale (3840 CSS px,
//     pixel ratio 1) draws at 1.5 and lays out as the 2560 x 1333 Wide target; the same screen with the
//     system already at 150 % stays at 1; the shell and the classic app resolve Auto the same way.
//   - Row content has capped widths as tokens: a field row at most 640, a list row's name at most 24em,
//     a home's list of rows at most 960.
//   - The kit and the homes do not pin what belongs to a label to the far edge of a row: the section
//     summary sits beside its caption, a field row stops at its cap, a window nav row's meta and
//     trailing note follow its label. The right-edge rules left are the spec's named exceptions.
// The live check at 3840 and 1600 px is src/tests/ui2-layout/proximity.sweep.test.ts.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as tokens from '../../theme/tokens'
import { resolveUiScale } from '../../store/uiPrefs'
import { frameMetrics } from '../../ui2/shell/layout'
import { resolveScale } from '../../ui2/shell/prefs'

type AutoScale = (cssWidth: number, pixelRatio: number) => number
const autoScaleFor = (): AutoScale => {
  const f = Reflect.get(tokens, 'autoScaleFor') as AutoScale | undefined
  expect(typeof f, 'tokens.ts names the auto interface scale (spec 5.1)').toBe('function')
  return f!
}

const css = (file: string) => readFileSync(file, 'utf8')
/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(text: string, selector: string): string {
  const at = text.split('\n').filter(line => line.startsWith(`${selector} {`))
  return at.map(line => line.slice(line.indexOf('{') + 1, line.lastIndexOf('}'))).join(';')
}

describe('WO-3385 auto scale above 2560', () => {
  it('a 4K window at 100 % system scale draws at 1.5 and lays out as the Wide 2560 x 1333 target', () => {
    const auto = autoScaleFor()
    expect(auto(3840, 1)).toBe(1.5)
    expect(auto(3200, 1)).toBe(1.5)
    expect(auto(3840, 1.1)).toBe(1.5)
    const m = frameMetrics(3840, 2000, auto(3840, 1))
    expect(m.sizeClass).toEqual({ width: 'wide', short: false })
    expect(Math.round(3840 / auto(3840, 1))).toBe(2560)
  })

  it('a screen the system has already scaled, or one 2560 wide or less, stays at 1', () => {
    const auto = autoScaleFor()
    expect(auto(2560, 1.5)).toBe(1) // 4K at Windows 150 %
    expect(auto(1920, 2)).toBe(1) // 4K at 200 %
    expect(auto(2560, 1)).toBe(1)
    expect(auto(1600, 1)).toBe(1)
    expect(auto(Number.NaN, 1)).toBe(1)
  })

  it('the shell and the classic app resolve Auto through that one rule', () => {
    const auto = autoScaleFor()
    for (const [w, r] of [[3840, 1], [2560, 1.5], [1600, 1], [3200, 1.1], [3440, 1]] as const) {
      expect(resolveUiScale('auto', w, r), `${w} x ${r}`).toBe(auto(w, r))
      expect(resolveScale('auto', w, r), `${w} x ${r}`).toBe(auto(w, r))
    }
    expect(resolveScale(1, 3840, 1)).toBe(1) // a fixed choice is never overridden
  })
})

describe('WO-3385 nearness: capped widths and nothing pinned far from its label', () => {
  it('the row caps are tokens on the New UI root', () => {
    const text = tokens.tokenCss()
    expect(text).toContain('--w-field-row:640px')
    expect(text).toContain('--kit-row-name-max:24em')
    expect(text).toContain('--w-list-row:960px')
    expect(text).toContain('--w-number-field:144px')
  })

  const surfaces = css('src/components/kit/surfaces/surfaces.css')
  const home = css('src/ui2/home/home.css')

  it('a section summary sits beside its caption (spec 6.4), not at the row end', () => {
    const summary = rule(surfaces, '.kit-section-summary')
    expect(summary).not.toBe('')
    expect(summary).not.toMatch(/margin-left:\s*auto/)
  })

  it('a field row stops at 640 and a list row name at 24em, so the value follows its label', () => {
    expect(rule(surfaces, '.kit-proprow')).toMatch(/max-width:\s*var\(--w-field-row/)
    expect(rule(surfaces, '.kit-browserrow-name')).toMatch(/max-width:\s*var\(--kit-row-name-max/)
  })

  it('a number field in a property row is as wide as a number, so its unit sits by the value', () => {
    expect(rule(surfaces, '.kit-proprow-value > .kit-number')).toMatch(/max-width:\s*var\(--w-number-field/)
  })

  it('a window nav row: its meta and trailing note follow the label', () => {
    expect(rule(surfaces, '.kit-window-navlabel')).toMatch(/flex:\s*0 1 auto/)
    expect(rule(surfaces, '.kit-window-nav-trailing')).not.toMatch(/margin-left:\s*auto/)
  })

  it("a home's list of rows stops at its cap; the extra width stays empty at the right", () => {
    expect(rule(home, '.ui2-tabhome-rows, .ui2-main-rows')).toMatch(/max-width:\s*var\(--w-list-row/)
  })

  it('the only right-edge rules left are the spec 5.2 exceptions, each named', () => {
    const pinned = (text: string) => text.split('\n')
      .filter(line => /margin-left:\s*auto|justify-content:\s*(space-between|flex-end)/.test(line))
      .map(line => line.slice(0, line.indexOf('{')).trim())
    expect(pinned(surfaces)).toEqual([
      '.kit-card-footer', // the footer's primary action (6.3)
      '.kit-confirm-actions', // a confirm pop-up's footer actions: the footer's primary action of a narrow card (6.3, 5.2)
      '.kit-window[data-panes] > .kit-card > .kit-card-header > .kit-card-help', // the card header's buttons (6.3)
      // Repinned (rule 7, 11-04): '[data-ui2] .sketch-context-parent' left this list. Icon audit 2
      // (04bba70e9f) set that row to justify-content: flex-start, and its chevron now keeps to the
      // menu's edge through its own margin-inline-start: auto (the kit menu's chevron), so no rule in
      // surfaces.css pins that row's content to the right any more.
    ])
    expect(pinned(home)).toEqual([
      '.ui2-console', // the strip's status pill sits at its right (6.8)
      '.ui2-console-foot', // the slim console card's footer (380 px card, #2492): the footer's primary action of a narrow card (6.3, 5.2)
      '.ui2-console-actions', // that footer's own button group, same narrow card (6.3, 5.2)
      '.ui2-lib-card-actions', // a small library card's own footer row (a card, narrow by itself)
    ])
  })
})
