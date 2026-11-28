// @vitest-environment jsdom
//
// Icon audit item 4 (11-04): the dialogs both UIs show (src/components/modals, and the Form, Relief
// and reference image palettes) imported stock icons directly, so the New UI showed a second icon
// look in every dialog. They now take their icons from modals/modalIcons.tsx: the kit chrome glyph in
// the New UI, the stock icon in Classic (ui/newUiIcon.tsx), by the same names.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { CHROME_GLYPHS } from '../../components/kit/actions/chromeGlyphs'


const src = path.resolve(__dirname, '../..')
const dialogFiles = [
  ...readdirSync(path.join(src, 'components/modals')).filter(n => /\.tsx?$/.test(n)).map(n => path.join(src, 'components/modals', n)),
  path.join(src, 'components/model3d/form/FormPanel.tsx'),
  path.join(src, 'components/model3d/relief/ReliefPanel.tsx'),
  path.join(src, 'components/model3d/referenceImage/ReferenceImagePanel.tsx'),
]

afterEach(() => { cleanup();  })

describe('Icon audit item 4: the dialogs draw kit glyphs in the New UI', () => {
  it('no dialog imports a stock icon, except through modalIcons', () => {
    const hits = dialogFiles
      .filter(f => !f.endsWith('modalIcons.tsx'))
      .filter(f => /import \{(?!\s*type\b)[^}]*\} from 'lucide-react'/.test(readFileSync(f, 'utf8')))
      .map(f => path.relative(src, f))
    // before: 24 files
    expect(hits).toEqual([])
  })

  it('maps every dialog icon to a chrome glyph that exists', async () => {
    const file = path.join(src, 'components/modals/modalIcons.tsx')
    expect(existsSync(file), 'a modalIcons module').toBe(true)
    const text = readFileSync(file, 'utf8')
    const ids = [...text.matchAll(/newUiIcon\([^\n]*,\s*'([a-z0-9-]+)'\)/g)].map(m => m[1])
    expect(ids.length, 'modalIcons maps the dialogs\' icons').toBeGreaterThan(60)
    expect(ids.filter(id => !(id in CHROME_GLYPHS))).toEqual([])
  })

  it('a dialog icon is the kit glyph in the New UI', async () => {
    const modalIconsPath = '../../components/modals/modalIcons'
    const icons = await import(/* @vite-ignore */ modalIconsPath).catch(() => null) as Record<string, React.ComponentType<{ size?: number }>> | null
    expect(icons, 'a modalIcons module').not.toBeNull()
    const { X } = icons!

    const ui2 = render(<X size={14} />)
    expect(ui2.container.querySelector('svg.kit-glyph[data-glyph-id="close"]')).not.toBeNull()

  })
})
