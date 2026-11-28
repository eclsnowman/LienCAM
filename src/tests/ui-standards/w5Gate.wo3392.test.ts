// WO-3392 (design wave W5): the conformance gate's source lint (spec 3 and 13). The recount on this
// tree is within the record in tools/w5-gate.json (warning mode: counts may only fall), strict mode
// fails on any hit, and each rule finds a planted example of what it bans and passes the allowed form.
import { describe, expect, it } from 'vitest'

type Counts = Record<string, number>
interface Hit { rule: string; line: number; text: string; file?: string }
interface Record_ { strict: boolean; counts: Counts; exceptions: { uppercase: { selector: string; reason: string }[] } }
interface W5Gate {
  RULE_NAMES: string[]
  scanText(path: string, text: string, exceptions?: Record_['exceptions']): Hit[]
  scanTree(): Hit[]
  countHits(hits: Hit[]): Counts
  compareGate(record: Record_, counts: Counts, strict?: boolean): { rule: string; was: number; now: number; why: string }[]
  readRecord(): Record_
  isStrict(record: Record_, env?: Record<string, string | undefined>): boolean
}
const gate = (await import(/* @vite-ignore */ new URL('../../../tools/w5-gate.mjs', import.meta.url).href)) as W5Gate

const rules = (path: string, text: string, exceptions?: Record_['exceptions']) => gate.scanText(path, text, exceptions).map(h => h.rule)

describe('WO-3392 W5 conformance gate (source lint)', () => {
  it('records every rule and an explicit strict-mode switch', () => {
    const record = gate.readRecord()
    expect(Object.keys(record.counts).sort()).toEqual([...gate.RULE_NAMES].sort())
    expect(typeof record.strict).toBe('boolean')
    for (const e of record.exceptions.uppercase) expect(e.reason).toMatch(/Spec \d/)
  })



  it('src/ui2 and the kit import no lucide icons (already zero: it may never come back)', () => {
    expect(gate.readRecord().counts.lucideImport).toBe(0)
    expect(gate.scanTree().filter(h => h.rule === 'lucideImport')).toEqual([])
  })

  it('strict mode fails on any hit; W5_STRICT=1 turns it on', () => {
    const record = { ...gate.readRecord(), strict: false }
    expect(gate.isStrict(record, {})).toBe(false)
    expect(gate.isStrict(record, { W5_STRICT: '1' })).toBe(true)
    const zero = { lucideImport: 0, rawFontSize: 0, uppercase: 0, dangerLink: 0 }
    const one = { ...record, counts: { ...zero, uppercase: 3 } }
    // a fall is fine in warning mode and still fails in strict mode while any hit is left
    expect(gate.compareGate(one, { ...zero, uppercase: 1 }, false)).toEqual([])
    expect(gate.compareGate(one, { ...zero, uppercase: 1 }, true)).toEqual([{ rule: 'uppercase', was: 3, now: 1, why: 'strict' }])
    expect(gate.compareGate(one, zero, true)).toEqual([])
    expect(gate.compareGate(one, { ...zero, uppercase: 4 }, false)).toEqual([{ rule: 'uppercase', was: 3, now: 4, why: 'rose' }])
  })

  it('lucideImport: a lucide import, static or dynamic, is a hit; a comment is not', () => {
    expect(rules('a.tsx', "import { X } from 'lucide-react'")).toEqual(['lucideImport'])
    expect(rules('a.ts', "const m = await import('lucide-react')")).toEqual(['lucideImport'])
    expect(rules('a.tsx', "// was: import { X } from 'lucide-react'")).toEqual([])
  })

  it('rawFontSize: a numeric size is a hit; a type token, em, 0 and a token shrunk to its container are not', () => {
    expect(rules('a.css', '.x { font-size: 13px; }')).toEqual(['rawFontSize'])
    expect(rules('a.css', '.x { font: 600 10px/1 var(--sans); }')).toEqual(['rawFontSize'])
    expect(rules('a.css', '.x { font-size: min(13px, calc(6cqw - 5px)); }')).toEqual(['rawFontSize'])
    expect(rules('a.tsx', 'const s = { fontSize: 12 }')).toEqual(['rawFontSize'])
    expect(rules('a.tsx', "const s = { fontSize: '12px' }")).toEqual(['rawFontSize'])
    expect(rules('a.css', '.x { font-size: var(--f-body); }')).toEqual([])
    expect(rules('a.css', '.x { font: 600 var(--f-cap)/1.2 var(--sans); }')).toEqual([])
    expect(rules('a.css', '.x { font-size: min(var(--f-display), calc(11cqw - 8px)); }')).toEqual([])
    expect(rules('a.css', '.x { font-size: 0; } .y { font-size: 1.1em; } .z { font-size: inherit; }')).toEqual([])
    expect(rules('a.tsx', "const s = { fontSize: 'var(--f-sec)' }")).toEqual([])
    expect(rules('a.css', '/* .x { font-size: 13px; } */')).toEqual([])
  })

  it('uppercase: text-transform uppercase is a hit unless its selector is a named spec exception', () => {
    expect(rules('a.css', '.cap { text-transform: uppercase; }')).toEqual(['uppercase'])
    expect(rules('a.tsx', "const s = { textTransform: 'uppercase' }")).toEqual(['uppercase'])
    expect(rules('a.css', '.cap { text-transform: uppercase; }', { uppercase: [{ selector: '.cap', reason: 'Spec 3.1' }] })).toEqual([])
    expect(rules('a.css', '.cap,\r\n.other { text-transform: uppercase; }', { uppercase: [{ selector: '.cap,\n.other', reason: 'Spec 3.1' }] })).toEqual([])
    expect(rules('a.css', '.cap { font-variant-caps: small-caps; text-transform: none; }')).toEqual([])
  })

  it('dangerLink: a destructive action drawn as a link is a hit; a kit danger Button is not', () => {
    expect(rules('a.tsx', '<a className="danger" onClick={remove}>Remove stock</a>')).toEqual(['dangerLink'])
    expect(rules('a.css', '.stock-remove-link { color: var(--err); }')).toEqual(['dangerLink'])
    expect(rules('a.css', '.row a { color: var(--err); }')).toEqual(['dangerLink'])
    expect(rules('a.tsx', '<Button kind="momentary" emphasis="danger" label="Delete" onPress={remove} />')).toEqual([])
    expect(rules('a.tsx', '<a href="https://example.org">Docs</a>')).toEqual([])
  })
})
