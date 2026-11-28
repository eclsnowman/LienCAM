import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CONTROL_TIER } from '../../theme/tokens'

// Control readability at machine distance (11-04 audit): the state chip, the DRO machine column,
// the jog steps, the run status line and the lamps read at arm's length with strong contrast,
// and every size still comes from its container (no fixed resolution).
const css = readFileSync('src/ui2/control/control.css', 'utf8')
const block = css.slice(css.indexOf('Control readability at machine distance'))

describe('Control readability at machine distance', () => {
  it('the state chip reads at body size, bold, with a filled tint per state', () => {
    expect(block).toMatch(/\[data-testid="control-state-chip"\] \{\s*font-size: var\(--fc-body\);\s*font-weight: 700;/)
    expect(block).toMatch(/\.control-state-hold, \.control-state-door\) \{\s*color: var\(--warn\); border-color: var\(--warn\); background: color-mix/)
    expect(block).toMatch(/\.control-state-run, \.control-state-jog\) \{\s*color: var\(--ok\); border-color: var\(--ok\); background: color-mix/)
    // owner ruling C2 (2026-11-18): E-STOP and ALARM wear the one stop red, not the theme's err
    expect(block).toMatch(/\.control-state-alarm \{\s*color: var\(--on-stop\); border-color: var\(--stop\); background: var\(--stop\);/)
  })

  it('the DRO machine column is larger, in the label colour, and still sized from its row', () => {
    // the size is the Control tier token (16 px), not a literal: the team head moved Control sizes
    // into CONTROL_TIER, so the rule names --fc-dro-machine and the token carries the 16
    expect(block).toMatch(/\.control-dro-machine \{\s*font-size: min\(var\(--fc-dro-machine\), calc\(7cqw - 5px\)\);\s*color: var\(--tx2\);/)
    expect(CONTROL_TIER.type.droMachine).toBe(16)
  })

  it('jog steps and lamps read at the label size outside compact', () => {
    expect(block).toMatch(/\.ui2-jog-steps \.control-chip-btn \{\s*font-size: var\(--fc-label\);/)
    expect(block).toMatch(/\.control-led-row \.control-led \{ font-size: var\(--fc-label\);/)
  })

  it('the run status line wraps to two lines instead of an ellipsis, compact included (1024 review)', () => {
    expect(block).toMatch(/\[data-ui2\] \.ui2-control-run \.control-transport-status > span \{[^}]*-webkit-line-clamp: 2;[^}]*white-space: normal;/)
  })

  it('compact keeps its own sizes (every size rule is scoped off compact or to the subnav chip)', () => {
    const rules = block.slice(0, block.indexOf('Control at 1024')).split('}').filter(r => r.includes('{') && !r.includes('control-transport-status'))
    for (const r of rules) {
      const sel = r.slice(0, r.indexOf('{'))
      expect(sel.includes(':not([data-ui2-width="compact"])') || sel.includes('control-state-chip')).toBe(true)
    }
  })
})

describe('Control at 1024: nothing the operator needs is cut off', () => {
  const at1024 = css.slice(css.indexOf('Control at 1024'))
  it('the run row wraps the bar under a whole operation headline instead of ellipsizing it', () => {
    expect(at1024).toMatch(/\.control-transport \.control-progress \{ flex-wrap: wrap;/)
    expect(at1024).toMatch(/\.control-transport \.control-operation \{ flex: 0 1 auto; min-width: 0; max-width: 100%; \}/)
  })
  // Owner 11-07 ("Asymmetry of these button alignments bothers me"): the step row uses the transport's three
  // equal columns; Single Block stays whole because the labels scale with the row (measured uncut at 1024 by
  // tools/capture/control-step-row-align.mjs), not because its column is wider.
  it('Single Block keeps its whole label in three equal columns under the transport tiles', () => {
    // Owner 2026-11-08: a single grid rule owns both rows, including the column gap.
    expect(css).toMatch(/:is\(\.control-uix-transport, \.control-uix-steprow\) \{\s*container-type: inline-size;\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);\s*column-gap: var\(--ui2-run-column-gap\);/)
    expect(css).toMatch(/\.control-uix-steprow > button \{ font-size: min\(1em, 4\.2cqw\); \}/)
    expect(css).not.toMatch(/\.control-uix-steprow \{ grid-template-columns: minmax\(min-content, 1\.3fr\)/)
  })
})
