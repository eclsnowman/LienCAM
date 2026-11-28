// Owner 11-23 (his picture at the machine): the Control program list stopped one progress row above
// the Run section, leaving an empty band. The list now reaches one panel gap above Run, and the
// open console's drag edge sits on the gap right above the console (under the progress row).
// Geometry proof in a real browser: tools/capture/control-run-gap.mjs (list-to-Run = 8 px at
// 1680x979 and 1680x1050, before and after a console drag; main was 49 px, 138 px after a drag).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = path.resolve(__dirname, '../../ui2/control')
const css = readFileSync(path.join(dir, 'controlFloating.css'), 'utf8')
const layout = readFileSync(path.join(dir, 'ControlRunLayout.tsx'), 'utf8')

function rule(selector: string): string {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('Control: no empty band above the Run section', () => {
  it('the program list spans both centre rows and stops one gap above the measured Run height', () => {
    const r = rule("[data-ui2] .ui2-control .ui2-control-floating:not([data-gcode-drawer='true']) .ui2-control-centre .control-program-listing-area")
    expect(r).toMatch(/grid-area:\s*1 \/ 2 \/ 3 \/ 3/)
    expect(r).toMatch(/align-self:\s*stretch/)
    expect(r).toMatch(/margin-bottom:\s*calc\(var\(--control-run-height, 0px\) \+ var\(--control-panel-gap\)\)/)
  })

  it('the layout publishes the Run height to the list (a non-inherited variable)', () => {
    expect(layout).toMatch(/'--control-run-height':\s*'[^']*\.control-program-listing-area/)
    expect(css).toMatch(/@property --control-run-height \{[^}]*inherits: false/)
  })

  it("the console's drag edge sits on the gap above the console, not above the progress row", () => {
    const r = rule('[data-ui2] .ui2-control-floating .ui2-control-centre > .ui2-control-contents > .ui2-console-height-handle')
    expect(r).toMatch(/align-self:\s*end/)
    expect(r).toMatch(/var\(--control-console-height, 0px\) \+ var\(--control-panel-gap\) \/ 2 - var\(--min-hit\) \/ 2/)
    expect(layout).toMatch(/'--control-console-height':\s*'[^']*\.ui2-console-height-handle/)
  })
})
