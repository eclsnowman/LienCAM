// W2d on Toolpath (WO-3386, recon section D): the heights figure's words are at least 10 px on
// screen. The figure's SVG is 260 units drawn about 240 px wide, so its text is set at 11 units.
// (Stop and Macro in the 2D menu: toolpathRibbonPost.wo3296; "Why?" on the card: toolpathAudit2.m3b7.)
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SCALE } from '../../theme/tokens'

/** The type tokens' sizes (tokens.ts tokenCss: --f-micro, --f-cap, ...). */
const TYPE_TOKEN: Readonly<Record<string, number>> = {
  '--f-micro': SCALE.type.micro, '--f-cap': SCALE.type.caption, '--f-sec': SCALE.type.section, '--f-body': SCALE.type.body,
  '--f-val': SCALE.type.value, '--f-title': SCALE.type.title, '--f-display': SCALE.type.display,
}

describe('WO-3386 Toolpath card', () => {
  it('the heights figure sets its labels and values at 11 units or more', () => {
    const css = readFileSync('src/ui2/operation-card/opcard.css', 'utf8')
    for (const cls of ['opcard-planes-label', 'opcard-planes-value']) {
      const rule = css.split('}').find(r => r.includes(`.${cls}`)) ?? ''
      // Repinned (rule 7, 11-05): W5 pay-down 1 (e5cdc18ddc) set these sizes through the type token
      // they equal (var(--f-cap), 11), as font-size or in the font shorthand; the check reads a
      // literal px size or that token's size, and the floor stays 11 units.
      const px = /font(?:-size)?:[^;]*?(\d+(?:\.\d+)?)px/.exec(rule)?.[1]
      const token = /font(?:-size)?:[^;]*?var\((--f-[a-z]+)\)/.exec(rule)?.[1]
      const size = px !== undefined ? Number(px) : token !== undefined ? TYPE_TOKEN[token] ?? 0 : 0
      expect(size, cls).toBeGreaterThanOrEqual(11)
    }
  })
})
