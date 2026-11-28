// C2 follow-up (W5 prep misses): Control draws the kit glyphs in the New UI, one look with the other
// workspaces. Every Control file takes its icons from controlIcons (kit Glyph in the New UI, the stock
// icon in Classic), and so does the viewport machine-info gear.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHROME_GLYPHS } from '../../components/kit/actions/chromeGlyphs'

const src = path.resolve(__dirname, '../..')
function files(dir: string): string[] {
  return readdirSync(dir).flatMap(n => {
    const f = path.join(dir, n)
    return statSync(f).isDirectory() ? files(f) : /\.tsx?$/.test(n) ? [f] : []
  })
}

describe('C2 Control icons', () => {
  it('imports no stock icon in Control or the machine-info gear, except through controlIcons', () => {
    const hits = [...files(path.join(src, 'components/machine')), path.join(src, 'components/viewport/ViewportOverlay.tsx')]
      .filter(f => !f.endsWith('controlIcons.tsx'))
      .filter(f => /from 'lucide-react'/.test(readFileSync(f, 'utf8')))
      .map(f => path.relative(src, f))
    expect(hits).toEqual([])
  })

  it('maps every Control icon to a kit glyph that exists', () => {
    const text = readFileSync(path.join(src, 'components/machine/controlIcons.tsx'), 'utf8')
    const ids = [...text.matchAll(/controlIcon\([^\n]*,\s*'([a-z0-9-]+)'\)/g)].map(m => m[1])
    expect(ids.length).toBeGreaterThan(40)
    const missing = ids.filter(id => !(id in CHROME_GLYPHS))
    expect(missing).toEqual([])
  })
})
