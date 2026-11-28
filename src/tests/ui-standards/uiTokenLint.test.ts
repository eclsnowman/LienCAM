// UI design rules (docs/design/UI-DESIGN-RULES.md, section 7): the token lint. Screens in src/ui2 and
// the kit take colours, font sizes and control heights from src/theme/tokens.ts. Today's hand-written
// values are recorded per file in tools/ui-token-baseline.json; this test fails only when a file gains
// one, so main stays green and every new screen starts clean.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

type Rule = 'rawColour' | 'rawFontSize' | 'rawControlHeight' | 'tokenOverride' | 'classicToken'
type Counts = Record<string, Record<Rule, number>>
interface Hit { rule: Rule; line: number; text: string; file: string }
interface TokenLint {
  REPO_ROOT: string
  RULES: Rule[]
  scanTree(root?: string): Promise<Hit[]>
  scanFile(path: string, raw: string, tokens: Set<string>, classic?: Set<string>): Omit<Hit, 'file'>[]
  tokenNames(root?: string): Promise<Set<string>>
  classicTokenNames(root?: string): Promise<Set<string>>
  countByFile(hits: Hit[]): Counts
  compareToBaseline(baseline: { files: Counts }, counts: Counts): { file: string; rule: Rule; was: number; now: number }[]
  readBaseline(): { files: Counts; accepted?: { rule: Rule; file: string; prop: string; values: string[]; ruling: string }[] }
  isAccepted(hit: Partial<Hit> & { prop?: string; value?: string }, accepted?: unknown[]): boolean
  STOP_RED: string
  scanStopReds(root?: string): { rule: string; file: string; line: number; text: string }[]
  scanStopCss(file: string, raw: string): { rule: string }[]
  pendantStop(root?: string): string | null
}
const lint = (await import(/* @vite-ignore */ new URL('../../../tools/ui-token-lint.mjs', import.meta.url).href)) as TokenLint

const scratch: string[] = []
afterAll(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }) })

const rulesOf = async (path: string, css: string) =>
  lint.scanFile(path, css, await lint.tokenNames(), await lint.classicTokenNames()).map(h => h.rule).sort()

describe('UI design rules: the token lint', () => {
  it('no file in src/ui2 or the kit gained a hand-written colour, font size, control height or token override', async () => {
    const rises = lint.compareToBaseline(lint.readBaseline(), lint.countByFile(await lint.scanTree()))
    // A rise names the file and rule; `node tools/ui-token-lint.mjs` prints the lines.
    expect(rises).toEqual([])
  })

  it('the baseline records only the five rules, as whole counts', () => {
    for (const counts of Object.values(lint.readBaseline().files)) {
      expect(Object.keys(counts).sort()).toEqual([...lint.RULES].sort())
      for (const n of Object.values(counts)) expect(Number.isInteger(n) && n >= 0).toBe(true)
    }
  })

  it('reads the token names from tokens.ts', async () => {
    const tokens = await lint.tokenNames()
    for (const t of ['--acc', '--tx', '--f-body', '--fc-body', '--h-ctl', '--hc-target', '--hc-target-desk', '--hc-head-desk', '--sp3', '--pad-ctl', '--stop']) expect(tokens.has(t)).toBe(true)
    const classic = await lint.classicTokenNames()
    expect(classic.has('--text-muted')).toBe(true)
    expect(classic.has('--acc')).toBe(false)
  })

  it('flags each kind of hand-written value (negative control)', async () => {
    expect(await rulesOf('a.css', '.x { color: #fff; background: rgb(0 0 0 / .2); border-color: white; }')).toEqual(['rawColour', 'rawColour', 'rawColour'])
    expect(await rulesOf('a.css', '.x { box-shadow: 0 3px 12px #0005; }')).toEqual(['rawColour'])
    expect(await rulesOf('a.css', '.x { color: color-mix(in srgb, var(--acc) 55%, #ffffff); }')).toEqual(['rawColour'])
    expect(await rulesOf('a.css', '.x { font-size: 12px; }')).toEqual(['rawFontSize'])
    expect(await rulesOf('a.css', '.x { height: 28px; min-height: 40px; line-height: 16px; }')).toEqual(['rawControlHeight', 'rawControlHeight', 'rawControlHeight'])
    expect(await rulesOf('a.css', '.x { --hc-target: 30px; }')).toEqual(['tokenOverride'])
    expect(await rulesOf('a.css', '.x { color: var(--text-muted); }')).toEqual(['classicToken'])
    expect(await rulesOf('a.tsx', "export const c = { color: '#ff0000' }\n")).toEqual(['rawColour'])
  })

  it('leaves token use, layout sizes and hairlines alone', async () => {
    const clean = [
      '.x { color: var(--tx); background: var(--panel); border: 1px solid var(--b1); }',
      '.x { background: transparent; color: currentColor; fill: inherit; }',
      '.x { color: color-mix(in srgb, var(--acc) 20%, transparent); }',
      '.x { color: var(--acc, #2f74c4); }',
      '.x { font-size: var(--f-body); font-size: 0.9em; font-size: min(var(--fc-dro), 8cqw); }',
      '.x { height: var(--h-ctl); min-height: calc(var(--hc-target) + 2px); }',
      '.x { height: 1px; max-height: 240px; min-height: 0; height: 100%; }',
      '.x { --hc-target: var(--hc-target-compact); --my-gap: 6px; }',
      ".x::before { content: 'red'; }",
      '.x { fill: url(#grad-1); }',
    ]
    for (const css of clean) expect(await rulesOf('a.css', css), css).toEqual([])
  })

  it('accepts only the owner-ruled token overrides, each with its ruling (C1, 2026-11-18)', () => {
    const accepted = lint.readBaseline().accepted ?? []
    for (const a of accepted) expect(a.ruling.length).toBeGreaterThan(20)
    const file = 'src/ui2/control/control.css'
    expect(lint.isAccepted({ rule: 'tokenOverride', file, prop: '--hc-target', value: '30px' }, accepted)).toBe(true)
    expect(lint.isAccepted({ rule: 'tokenOverride', file, prop: '--hc-target', value: '24px' }, accepted)).toBe(true)
    expect(lint.isAccepted({ rule: 'tokenOverride', file, prop: '--hc-target', value: '20px' }, accepted)).toBe(false)
    expect(lint.isAccepted({ rule: 'tokenOverride', file: 'src/ui2/model/model.css', prop: '--hc-target', value: '30px' }, accepted)).toBe(false)
  })

  it('a planted hand-written colour in a copy of the screens is a rise', async () => {
    const copy = mkdtempSync(join(tmpdir(), 'ui-token-lint-'))
    scratch.push(copy)
    for (const part of ['src/ui2', 'src/components/kit', 'src/theme']) cpSync(join(lint.REPO_ROOT, part), join(copy, part), { recursive: true })
    const before = lint.countByFile(await lint.scanTree(copy))
    expect(lint.compareToBaseline({ files: before }, before)).toEqual([])
    const planted = 'src/ui2/planted/planted.css'
    mkdirSync(dirname(join(copy, planted)), { recursive: true })
    writeFileSync(join(copy, planted), '.planted { color: #123456; height: 30px; }\n')
    const rises = lint.compareToBaseline({ files: before }, lint.countByFile(await lint.scanTree(copy)))
    expect(rises).toEqual([
      { file: planted, rule: 'rawColour', was: 0, now: 1 },
      { file: planted, rule: 'rawControlHeight', was: 0, now: 1 },
    ])
  })

  describe('the one stop red (owner ruling C2, 2026-11-18: "Use #d7191c everywhere")', () => {
    it('tokens.ts, the emitted --stop and the pendant all carry #d7191c', async () => {
      const { STOP, tokenCss } = await import('../../theme/tokens')
      expect(STOP.stop).toBe(lint.STOP_RED)
      expect(lint.STOP_RED).toBe('#d7191c')
      expect(tokenCss()).toContain('--stop:#d7191c')
      expect(lint.pendantStop()).toBe('#d7191c')
    })

    it('no stop surface in src/ui2, the kit or the pendant wears another red', () => {
      expect(lint.scanStopReds()).toEqual([])
    })

    it('catches a retired red, a stop red written by hand, and a stop surface in the error red (negative control)', () => {
      const rules = (file: string, css: string) => lint.scanStopCss(file, css).map(h => h.rule)
      expect(rules('a.css', '.control-btn-estop { background: #e5484d; }')).toEqual(['stopLiteral'])
      expect(rules('a.css', '.x { border-color: #d7191c; }')).toEqual(['stopLiteral'])
      expect(rules('a.css', '.btn-reset { background: #e05252; }')).toEqual(['stopLiteral'])
      expect(rules('a.css', '.control-state-alarm { background: var(--err); }')).toEqual(['stopSurface'])
      expect(rules('a.css', '.st-alarm { color: var(--red-500); }')).toEqual(['stopSurface'])
      expect(rules('a.css', '.control-btn-stop { border-color: color-mix(in srgb, var(--err) 50%, transparent); }')).toEqual(['stopSurface'])
      // allowed: the token, the pendant's one definition, and the theme error red away from stop surfaces
      expect(rules('a.css', '.control-btn-estop { background: var(--stop); color: var(--on-stop); }')).toEqual([])
      expect(rules('pendant/app/app.css', ':root { --stop: #d7191c; }')).toEqual([])
      expect(rules('a.css', '.notice-error { color: var(--err); border-color: #e5605a; }')).toEqual([])
    })
  })
})
