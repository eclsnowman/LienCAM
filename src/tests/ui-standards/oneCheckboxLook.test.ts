// 11-05 (owner, Mission Control): "the display look has both a radio button and a check box? It
// should only have one, and match our UI standards." The Show card drew each row's on/off as a raw
// checkbox restyled round with a centre dot, so it read as a radio. On/off is the kit Toggle (spec,
// Inputs: the square checkbox), and a choice of one is the kit Segmented.
//
// The guard: a raw <input type="checkbox|radio"> (or one made in the DOM) lives only in the kit's own
// inputs. By rule:
// - KIT INPUTS (src/components/kit/inputs/): the kit's Toggle and Segmented are where they are drawn.
// - NEW UI (src/ui2/, the rest of src/components/kit/): none. These screens use the kit parts.
// - CLASSIC ONLY: a file only the classic shell draws may keep its raw inputs until old-UI removal
//   slice 3 deletes it; its count is frozen and may only fall (Architect ruling 11-05: the ratchet
//   is for Classic-only files alone).
// - NEW UI RENDERED, SCHEDULED: shared src/components files the New UI draws (its shell hosts
//   ControlPage, PropertiesPanel, Viewport, the model scene runtime and the classic modals in
//   src/ui2/shell/hosts.tsx, so everything they import is drawn there too). owner, 11-05: "make sure
//   all elements already built obey this". A ratchet too: its counts only go down, it never takes a
//   new entry, and it must be EMPTY BEFORE THE BETA CUT (Architect ruling 11-05) as each file moves
//   to the kit Toggle / Segmented. On 11-05 every one of the 45 files
//   with raw inputs is reached from the New UI shell, so CLASSIC_ONLY starts empty.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const RAW = /<input\b[^>]*?\btype=(?:"|'|\{\s*['"])(checkbox|radio)\b|\.type\s*=\s*['"](checkbox|radio)['"]|setAttribute\(\s*['"]type['"]\s*,\s*['"](checkbox|radio)/gs

/** CLASSIC ONLY: raw inputs per file, frozen; none on 11-05. */
const CLASSIC_ONLY: Readonly<Record<string, number>> = {}

/** NEW UI RENDERED, SCHEDULED: raw inputs per file on 11-05. A ratchet that never takes a new entry
 *  and must be empty before the Beta cut; lower a number, or drop the row, as a file moves to the kit. */
const NEW_UI_SCHEDULED: Readonly<Record<string, number>> = {
}

function sources(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name).replaceAll('\\', '/')
    if (e.isDirectory()) { if (p !== 'src/tests') sources(p, out) } else if (/\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}
const counts = new Map(sources('src').map(f => [f, [...readFileSync(f, 'utf8').matchAll(RAW)].length] as const).filter(([, n]) => n > 0))

describe('one checkbox look: raw checkbox and radio inputs live only in the kit inputs', () => {
  it('the kit Toggle is a raw checkbox under its square box (the rule finds it)', () => {
    expect(counts.get('src/components/kit/inputs/parts.tsx')).toBe(1)
  })

  it('the New UI and the kit outside its inputs draw none (Show card rows are the kit Toggle)', () => {
    const offenders = [...counts.keys()].filter(f => (f.startsWith('src/ui2/') || f.startsWith('src/components/kit/')) && !f.startsWith('src/components/kit/inputs/'))
    expect(offenders).toEqual([])
  })

  const FROZEN: Readonly<Record<string, number>> = { ...CLASSIC_ONLY, ...NEW_UI_SCHEDULED }

  it('no file under src/ui2 or the kit is on a frozen list, and no file is on both', () => {
    expect(Object.keys(FROZEN).filter(f => f.startsWith('src/ui2/') || f.startsWith('src/components/kit/'))).toEqual([])
    expect(Object.keys(CLASSIC_ONLY).filter(f => f in NEW_UI_SCHEDULED)).toEqual([])
  })

  it('a frozen file never adds one, and no new file starts', () => {
    const rises = [...counts].filter(([f]) => !f.startsWith('src/ui2/') && !f.startsWith('src/components/kit/'))
      .filter(([f, n]) => n > (FROZEN[f] ?? 0)).map(([f, n]) => `${f}: ${n} (allowed ${FROZEN[f] ?? 0})`)
    expect(rises).toEqual([])
  })

  it('the frozen lists hold no stale rows (lower the number when a file moves to the kit)', () => {
    const stale = Object.entries(FROZEN).filter(([f, n]) => (counts.get(f) ?? 0) < n).map(([f, n]) => `${f}: ${counts.get(f) ?? 0} < ${n}`)
    expect(stale).toEqual([])
  })

  it('the Show card CSS has no round raw-checkbox restyle left', () => {
    const css = readFileSync('src/components/kit/actions/actions.css', 'utf8')
    expect(css).not.toMatch(/kit-showcard-check/)
  })
})
