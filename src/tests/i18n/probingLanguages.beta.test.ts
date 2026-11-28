// Beta rehearsal 2026-11-10: the probing screen in es, de and fr. Its words are translated (machine
// translation, unreviewed), keep every placeholder, and the picture caption fits its strip.
import { describe, expect, it } from 'vitest'
import { ENGLISH_CATALOG, loadCatalog } from '../../i18n/catalogs'
import type { CatalogTree } from '../../i18n/catalogs'
import { captionLines } from '../../components/machine/probing/ProbeStepPicture'

const englishProbing = ENGLISH_CATALOG['probing-screens'] as Record<string, string>
const placeholders = (s: string) => [...s.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]).sort()
// The words the operator sees on the probing screen's frame: view names, buttons, the picture strip.
const shown = Object.keys(englishProbing).filter((k) => /^(probingScreen\d+|probeStepPicture\d+|faceNamed)$/.test(k))

describe('probing screen languages', () => {
  it('English keeps its words: a face reads side first ("left wall")', () => {
    expect(englishProbing.faceNamed).toBe('{{side}} {{face}}')
  })

  for (const lang of ['es', 'de', 'fr'] as const) {
    it(`${lang}: every probing-screen word is translated with the same placeholders`, async () => {
      const catalog = (await loadCatalog(lang)) as CatalogTree
      const probing = catalog['probing-screens'] as Record<string, string>
      expect(shown.length).toBeGreaterThan(20)
      for (const key of shown) {
        expect(probing[key], `${lang} ${key}`).toBeTypeOf('string')
        expect(placeholders(probing[key]), `${lang} ${key}`).toEqual(placeholders(englishProbing[key]))
      }
      // the view names are not left in English
      expect(probing.probingScreen18).not.toBe(englishProbing.probingScreen18)
    })
  }

  it('the picture caption: one line when it fits, else two at " - "; each translated half is short', async () => {
    expect(captionLines('BEFORE START - preview (nothing moves)', 600)).toEqual([{ text: 'BEFORE START - preview (nothing moves)', size: 20 }])
    expect(captionLines('BEFORE START - preview (nothing moves)', 200).map((l) => l.text)).toEqual(['BEFORE START', 'preview (nothing moves)'])
    for (const lang of ['es', 'de', 'fr'] as const) {
      const probing = ((await loadCatalog(lang)) as CatalogTree)['probing-screens'] as Record<string, string>
      // the 1120 x 630 strip holds about 17 bold characters a line
      for (const half of probing.probeStepPicture1.split(' - ')) expect(half.length, `${lang} ${half}`).toBeLessThanOrEqual(17)
    }
  })
})
