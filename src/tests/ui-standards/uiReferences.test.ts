// Approved reference screens (docs/design/references/README.md): every workspace folder exists and holds
// only README.md or a reference named <screen>-<W>x<H>.png; the screens gate holds a visible PR with no
// SCREENS compare, and the merge tool's card for the owner carries the reference compare.
import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

interface Pr { number: number; title: string; body: string; files: string[] }
interface Card { reason: string; title: string; body: string; options: string; pictures: string[] }
interface Refs {
  REFERENCES_DIR: string
  WORKSPACES: string[]
  SCREENS: { id: string; workspace: string; view?: string }[]
  CHECK_SIZES: [number, number][]
  sizeName(s: [number, number]): string
  workspacesForFiles(files: string[]): string[]
  missingScreens(body: string, workspaces: string[]): string[]
  referenceLines(workspaces: string[], opts?: { exists?: (p: string) => boolean }): string[]
  visibleCard(pr: Pr, opts?: { exists?: (p: string) => boolean }): Card
  cardCommand(card: Card): string
  scrollKind(s: { items: number; sameShare: number; itemHeight: number; allowedBy?: string | null }): 'list' | 'layout' | 'allowed'
  ALLOWED_SCROLL: { within: string; rule: string }[]
}
interface MergeBatch { screensGate(pr: Pr, cardAnswer?: string): { why: string; card: Card | null } | null }
const refs = (await import(/* @vite-ignore */ new URL('../../../tools/lib/ui-references.mjs', import.meta.url).href)) as Refs
const merge = (await import(/* @vite-ignore */ new URL('../../../tools/merge-batch.mjs', import.meta.url).href)) as MergeBatch

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const row = (screen: string, rest = '0.0% of pixels changed | no reference yet | 0 -> 0 | x.png') => `| ${screen} | 1680x979 | ${rest} |`
const body = (...rows: string[]) => ['Spec rules: none', '', 'SCREENS: main a vs branch b', '', '| Screen | Size |', '|---|---|', ...rows].join('\n')

describe('reference folders', () => {
  it('has one folder per workspace, holding only a README or a named reference', () => {
    const sizes = refs.CHECK_SIZES.map(refs.sizeName)
    for (const w of refs.WORKSPACES) {
      const dir = join(ROOT, refs.REFERENCES_DIR, w)
      expect(existsSync(join(dir, 'README.md')), `${dir}/README.md`).toBe(true)
      const screens = refs.SCREENS.filter(s => s.workspace === w).map(s => s.id)
      for (const f of readdirSync(dir)) {
        if (f === 'README.md' || f === '.gitkeep') continue
        const m = /^(.+)-(\d+x\d+)\.png$/.exec(f)
        expect(m && screens.includes(m[1]) && sizes.includes(m[2]), `${w}/${f} is not <screen>-<WxH>.png`).toBe(true)
      }
    }
  })

  it('lists every Control tab as its own screen', () => {
    expect(refs.SCREENS.filter(s => s.workspace === 'control').map(s => s.view)).toEqual(['main', 'offsets', 'tools', 'probing', 'routines', 'machine'])
  })
})

describe('scroll bars', () => {
  it('leaves out list panes by rule and counts columns, cards and forms', () => {
    // Shapes measured on Control at 1680x979: the G-code listing, a Control column, a card body.
    expect(refs.scrollKind({ items: 82, sameShare: 80 / 82, itemHeight: 19 })).toBe('list')
    expect(refs.scrollKind({ items: 4, sameShare: 1, itemHeight: 220 })).toBe('layout')
    expect(refs.scrollKind({ items: 10, sameShare: 0.6, itemHeight: 26 })).toBe('layout')
    // Many identical tall items is still a column of cards, not a list.
    expect(refs.scrollKind({ items: 12, sameShare: 1, itemHeight: 120 })).toBe('layout')
  })

  it('allows only the owner exceptions, each citing its ruling', () => {
    expect(refs.ALLOWED_SCROLL.map(a => a.within)).toEqual(['[data-testid="machine-definition-panel"]'])
    for (const a of refs.ALLOWED_SCROLL) expect(a.rule).toMatch(/UI-ARCHITECTURE\.md.*one stated exception to no-scroll/)
    expect(refs.scrollKind({ items: 10, sameShare: 0.6, itemHeight: 40, allowedBy: refs.ALLOWED_SCROLL[0].rule })).toBe('allowed')
  })
})

describe('screens gate', () => {
  it('maps a visible file to the workspaces it can change', () => {
    expect(refs.workspacesForFiles(['src/ui2/control/control.css', 'src/components/machine/JogPanel.tsx'])).toEqual(['control'])
    expect(refs.workspacesForFiles(['src/ui2/setup/SetupCard.tsx', 'src/ui2/toolpath/x.css'])).toEqual(['setup', 'toolpath'])
    expect(refs.workspacesForFiles(['src/components/kit/Button.tsx'])).toEqual(refs.WORKSPACES)
    expect(refs.workspacesForFiles(['src/lib/cam/x.ts', 'src/tests/ui2/a.test.tsx'])).toEqual([])
  })

  it('drafts the owner card with the reference compare, then lets the PR land on the card answer', () => {
    const pr = {
      number: 9, title: 'Control layout restore', files: ['src/ui2/control/control.css'],
      body: body(row('control-main', '21.4% of pixels changed | no reference yet | 3 -> 1 | docs/e/main-control-main-1680x979.png docs/e/branch-control-main-1680x979.png docs/e/compare-control-main-1680x979.png'), row('control-offsets')),
    }
    const gate = merge.screensGate(pr)
    expect(gate?.why).toMatch(/MC card, pass --card 9=/)
    const card = gate!.card!
    expect(card.options.split('|')[0]).toMatch(/\(recommended\)/)
    expect(card.body).toMatch(/Reference compare:\n- control: no approved reference yet/)
    expect(card.body).toMatch(/control-main: 21.4% of pixels changed; no reference yet/)
    expect(card.body).toMatch(/Recommendation:/)
    // Only the screens that changed, and only the real 1680x979 screens, not the wide sheet.
    expect(card.pictures).toEqual(['docs/e/main-control-main-1680x979.png', 'docs/e/branch-control-main-1680x979.png'])
    expect(refs.cardCommand(card)).toMatch(/^node tools\/mc\/card\.mjs --needs-eric '/)
    expect(merge.screensGate(pr, 'card 120: yes')).toBeNull()
  })

  it('names the approved reference when one exists', () => {
    const exists = (p: string) => p.endsWith('control-main-1680x979.png')
    expect(refs.referenceLines(['control'], { exists })[0]).toMatch(/compared with the approved reference \(control-main\); no reference yet for control-offsets/)
    const card = refs.visibleCard({ number: 3, title: 't', files: ['src/ui2/control/a.tsx'], body: body(row('control-main', '2% of pixels changed | 1.0% differ | 0 -> 0 | main-control-main-1680x979.png')) }, { exists })
    expect(card.pictures.at(-1)).toBe('docs/design/references/control/control-main-1680x979.png')
  })
})
