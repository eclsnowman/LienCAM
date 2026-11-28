// W2d on the Design tab (WO-3386; part editor audit 2026-11-03 rows B2, B3, B4):
// - B4 (spec 6.2, one ribbon button): a big ribbon tool that is one of a choice (the sketch tools)
//   has no frame at rest, like every other ribbon tool.
// - B2, B3 (spec 9, one prompt bar, top centre): the part editor's shipped pick bars (a sketch
//   tool's step bar, the workbench confirm bars such as the New sketch plane pick) take the kit
//   prompt bar's look and sit at the top of the view, never over the view toolbar at the bottom.
// B8 (one Cancel and one OK) is pinned in modelWorkspace.wo3310.test.tsx.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const rules = (file: string, pick: RegExp) =>
  readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('}').filter(r => pick.test(r.split('{')[0] ?? ''))

describe('WO-3386 Design chrome', () => {
  it('B4: a big choice tool at rest has no frame', () => {
    const r = rules('src/components/kit/actions/actions.css', /data-form="big"\]\[data-kind="choice"\]\[data-on="false"\]/)
    expect(r.length).toBe(1)
    expect(r[0]).toMatch(/--kit-bd:\s*transparent/)
  })

  it('spec 6.2 captions: a caption with no menu is plain text (no hand cursor); a menu caption is the button', () => {
    const plain = rules('src/components/kit/actions/actions.css', /span\.kit-ribbongroup-caption/)
    expect(plain.join(' ')).toMatch(/cursor:\s*default/)
    const menu = rules('src/components/kit/actions/actions.css', /button\.kit-ribbongroup-caption\s*$/)
    expect(menu.join(' ')).toMatch(/cursor:\s*pointer/)
  })

  it('B2, B3: the sketch step bar and the workbench confirm bar sit top centre in the New UI view, in the kit prompt bar look', () => {
    for (const bar of ['sketch-prompt-bar', 'workbench-confirm-bar']) {
      const r = rules('src/ui2/view/view.css', new RegExp(`\\[data-ui2\\] \\.ui2-view \\.${bar}(,|\\s*$)`))
      expect(r.length, bar).toBeGreaterThan(0)
      const body = r.join(' ')
      expect(body, bar).toMatch(/top:\s*var\(--sp4\)/)
      expect(body, bar).toMatch(/bottom:\s*auto/)
      expect(body, bar).toMatch(/background:\s*var\(--panel\)/)
      expect(body, bar).toMatch(/border-radius:\s*var\(--r-lg\)/)
    }
  })
})
