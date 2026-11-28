// Icon audit follow-up (src/tests/evidence/ICON-AUDIT): the view cube's Look and Floor buttons, every
// help button, the Post card, the themed select and the standard disclosure draw kit glyphs in the New
// UI (one look per surface), and the Form ribbon's first group fits on one line.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHROME_GLYPHS } from '../../components/kit/actions/chromeGlyphs'

const src = path.resolve(__dirname, '../..')
const read = (f: string) => readFileSync(path.join(src, f), 'utf8')

describe('icon audit follow-up', () => {
  it('takes no stock icon straight from the set in the files the audit found mixed', () => {
    const files = ['components/kit/actions/ViewCube.tsx', 'components/modals/PostProcessModal.tsx',
      'components/ui/ThemedListbox.tsx', 'components/ui/DisclosureSection.tsx']
    expect(files.filter(f => /from 'lucide-react'/.test(read(f)))).toEqual([])
  })

  it('maps every shared icon to a kit glyph that exists', () => {
    const ids = [...read('components/ui/sharedIcons.tsx').matchAll(/newUiIcon\([^\n]*,\s*'([a-z0-9-]+)'\)/g)].map(m => m[1])
    expect(ids.length).toBeGreaterThan(8)
    expect(ids.filter(id => !(id in CHROME_GLYPHS))).toEqual([])
    expect(['grid', 'cube', 'help'].filter(id => !(id in CHROME_GLYPHS))).toEqual([])
  })

  it('draws one help look: the kit help glyph, never a text "?"', () => {
    const kit = read('components/kit/surfaces/index.tsx')
    expect(kit).not.toMatch(/>\?<\/button>/)
    expect(kit.match(/<Glyph id="help"/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
    expect(read('components/kit/surfaces/surfaces.css')).not.toMatch(/content: '\?'/)
    expect(read('components/ui/HelpLink.tsx')).toMatch(/<Glyph id="help"/)
  })

  it('gives the Form ribbon one-word first groups (owner 11-14: the starters are Shape and Build menus)', () => {
    const toolTable = read('ui2/model-modes/toolTable.ts')
    expect(toolTable).toMatch(/id: 'shape', captionKey: modeKey\('groupShape'\), menu: true/)
    expect(toolTable).toMatch(/id: 'build', captionKey: modeKey\('groupBuild'\), menu: true/)
    // The owner 11-14 second card: Symmetry is one drop-down too
    expect(toolTable).toMatch(/id: 'symmetry', captionKey: wb\('useFormSession\.symmetry'\), menu: true/)
  })
})
