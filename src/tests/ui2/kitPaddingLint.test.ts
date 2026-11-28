// The operator, 11-03: "you are not maintaining proper button padding around text in buttons and
// pills. This needs to be automatic from our design guidelines. This should not be able to happen."
// (the Show card's Translucent segment touched its edge). The kit's text controls (Button, Segmented,
// Pill and the card buttons) take their side padding from the pad tokens (--pad-ctl, --pad-chip,
// --pad-tile) and never shrink under their label. This test holds the stylesheets to that: outside
// the kit, a rule that styles one of those controls may set its side padding only to a pad token,
// and may not let it squeeze under its text (min-width 0, a max-width, or an ellipsis). The one
// exception is a rule that also takes the control's box away (no background and no border), which
// turns it into plain text with nothing to pad against. The screen itself is held by
// src/tests/ui2-layout/textPadding.sweep.test.ts.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import postcss, { type Declaration, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve('src')
const KIT = path.join(SRC, 'components', 'kit')
/** the kit's text controls: the ones whose label sits inside a box */
const TEXT_CONTROL = /\.kit-(button|segment|pill|card-ghost|card-cancel|card-primary|showcard-summary)(?![\w-])/
/** an icon-only button has no label to pad */
const ICON_ONLY = /\[data-form=["']?icon["']?\]/
const SIDE_PADDING = new Set(['padding', 'padding-left', 'padding-right', 'padding-inline', 'padding-inline-start', 'padding-inline-end'])
const PAD_TOKEN = /^var\(--pad-(ctl|chip|tile)\)$/

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'tests' || name === 'node_modules') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) cssFiles(full, out)
    else if (name.endsWith('.css')) out.push(full)
  }
  return out
}

/** The horizontal paddings a padding declaration sets, as written. */
function sides(decl: Declaration): string[] {
  const parts = postcss.list.space(decl.value)
  if (decl.prop === 'padding') {
    if (parts.length === 1) return [parts[0]]
    if (parts.length <= 3) return [parts[1]]
    return [parts[1], parts[3]]
  }
  if (decl.prop === 'padding-inline') return parts
  return [parts[0]]
}

const unboxed = (rule: Rule): boolean => {
  let bg = false, border = false
  rule.walkDecls(d => {
    if (/^background(-color)?$/.test(d.prop) && /^(none|transparent)$/.test(d.value.trim())) bg = true
    if (d.prop === 'border' && /^(0|none)$/.test(d.value.trim())) border = true
  })
  return bg && border
}

/** What one rule does wrong to a kit text control, if anything. */
function lintRule(rule: Rule, where: string): string[] {
  const out: string[] = []
  const selectors = rule.selectors.filter(s => {
    const last = s.trim().split(/\s+|>|\+|~/).filter(Boolean).pop() ?? ''
    return TEXT_CONTROL.test(last) && !ICON_ONLY.test(last) && !/::?(before|after)/.test(last)
  })
  if (selectors.length === 0 || unboxed(rule)) return out
  const at = `${where}:${rule.source?.start?.line} ${selectors[0].trim()}`
  // a big (icon-over-caption) button wraps its label to two lines by design, so its width cap is the kit's
  const big = selectors.every(s => /\[data-form=["']?big["']?\]/.test(s))
  // "kit-pad: ellipsis" marks a control that gives way by ellipsizing its label INSIDE its pad (the
  // tooltip keeps the full text); the sweep still checks that the pad survives
  let ellipsis = false
  rule.walkComments(c => { if (/kit-pad:\s*ellipsis/.test(c.text)) ellipsis = true })
  rule.each(node => {
    if (node.type !== 'decl') return
    if (SIDE_PADDING.has(node.prop)) {
      for (const v of sides(node)) if (!PAD_TOKEN.test(v)) out.push(`${at}: ${node.prop} ${node.value} (side padding must be var(--pad-ctl|chip|tile))`)
    }
    if (ellipsis) return
    if (node.prop === 'min-width' && /^0(px)?$/.test(node.value.trim())) out.push(`${at}: min-width 0 lets the control squeeze under its label`)
    if (node.prop === 'max-width' && !big && node.value.trim() !== 'none') out.push(`${at}: max-width ${node.value} caps the control under a long label`)
    if (node.prop === 'text-overflow' && node.value.trim() === 'ellipsis') out.push(`${at}: an ellipsis cuts the label instead of growing the control`)
  })
  return out
}

function lintCss(css: string, where: string): string[] {
  const out: string[] = []
  postcss.parse(css, { from: where }).walkRules(rule => { out.push(...lintRule(rule, where)) })
  return out
}

describe('kit text padding comes from the pad tokens', () => {
  it('no stylesheet outside the kit overrides a text control\'s padding or lets it squeeze', () => {
    const found = cssFiles(SRC)
      .filter(f => !f.startsWith(KIT + path.sep))
      .flatMap(f => lintCss(readFileSync(f, 'utf8'), path.relative(SRC, f).split(path.sep).join('/')))
    expect(found).toEqual([])
  })

  it('the kit itself pads its text controls with the pad tokens', () => {
    const kit = cssFiles(KIT).map(f => readFileSync(f, 'utf8')).join('\n')
    expect(kit).toMatch(/\.kit-button \{[^}]*padding: 0 var\(--pad-ctl\)/)
    expect(kit).toMatch(/\.kit-segment \{[^}]*padding: 0 var\(--pad-ctl\)/)
    expect(kit).toMatch(/\.kit-pill \{[^}]*padding: 0 var\(--pad-chip\)/)
    expect(kit).toMatch(/\.kit-segment \{[^}]*min-width: max-content/)
    expect(kit).toMatch(/\.kit-button \{[^}]*min-width: max-content/)
  })

  it('catches the overrides it is there for (negative control)', () => {
    const lint = (css: string) => lintCss(css, 'sample.css')
    expect(lint('.x .kit-segment { flex: 1; min-width: 0; padding: 0 var(--sp2); }')).toHaveLength(2)
    expect(lint('.x .kit-segment { overflow: hidden; text-overflow: ellipsis; }')).toHaveLength(1)
    expect(lint('.x .kit-button { padding: 0; }')).toHaveLength(1)
    expect(lint('.x .kit-button { padding: 0 var(--pad-chip); }')).toHaveLength(0)
    expect(lint('.x .kit-pill { padding: 0; border: 0; background: none; }')).toHaveLength(0)
    expect(lint('.x .kit-button[data-form="icon"] { padding: 0; }')).toHaveLength(0)
    expect(lint('.x .kit-button .kit-icon { padding: 0; }')).toHaveLength(0)
    expect(lint('.x .kit-button { /* kit-pad: ellipsis */ min-width: 0; padding: 0; }')).toHaveLength(1)
    expect(lint('.x .kit-button[data-form="big"] { max-width: 9em; }')).toHaveLength(0)
  })
})
