import { chromium } from 'playwright'
import { describe, expect, it } from 'vitest'

type Findings = Record<string, Record<string, { n: number; ex: string }>>
const anatomy = await import(/* @vite-ignore */ new URL('../../../tools/w5-anatomy.mjs', import.meta.url).href) as { scanAnatomyPage(): Findings }
const lint = await import(/* @vite-ignore */ new URL('../../../tools/w5-anatomy-lint.mjs', import.meta.url).href)
const census = await import(/* @vite-ignore */ new URL('../../../tools/w5-census.mjs', import.meta.url).href)
const gate = await import(/* @vite-ignore */ new URL('../../../tools/w5-gate.mjs', import.meta.url).href)

const fixtures: [string, string][] = [
  ['doubleFrame', '<span class="kit-field kit-text"><input style="border:1px solid red" /></span>'],
  ['doubleArrow', '<span class="kit-field kit-select"><select style="appearance:auto"><option>One</option></select><span class="kit-chevron"></span></span>'],
  ['singleSelectSection', '<details open><summary>Source</summary><select><option>One</option><option>Two</option></select></details>'],
  ['repeatedCaption', '<div data-kit="Section"><button class="kit-section-header"><span class="kit-section-caption">Source</span></button><div class="kit-section-body"><h3>Source</h3></div></div>'],
  ['lowercaseLabel', '<div class="kit-proprow-label">feed rate</div>'],
  ['internalMetadata', '<p>Schema version: 3</p><p>Provenance: imported</p><p>id: abc123</p>'],
]

describe('W5 anatomy negative controls (Owner 2026-11-09)', () => {
  it('detects each rendered defect and rejects it against a zero record', async () => {
    // PW_CHROMIUM (optional) names a Chromium binary when Playwright's own build is not installed,
    // as the tooltip layout test and tools/w5-census.mjs already allow.
    const executablePath = process.env.PW_CHROMIUM
    const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath, args: ['--no-sandbox'] } : {}) })
    try {
      const page = await browser.newPage()
      const render = (html: string) => page.setContent(`<style>.kit-field{display:inline-flex;border:1px solid black;padding:2px}input,select{border:0;box-shadow:none;appearance:none}.kit-chevron{display:inline-block;width:8px;height:8px;border-bottom:1px solid black}</style><main data-ui2>${html}</main>`)
      for (const [rule, html] of fixtures) {
        await render(html)
        const result = await page.evaluate(anatomy.scanAnatomyPage)
        expect(Object.keys(result[rule]), rule).not.toHaveLength(0)
        if (rule === 'internalMetadata') expect(Object.values(result[rule]).reduce((n, hit) => n + hit.n, 0)).toBe(3)
        const counts = census.countsOf([{ size: '1600x1000', surface: 'fixture', ...result }])
        const zero = Object.fromEntries(census.BAGS.map((b: string) => [b, 0]))
        expect(census.compareCensus({ counts: { '1600x1000 fixture': zero } }, counts, false).some((f: { bag: string }) => f.bag === rule), rule).toBe(true)
      }
      // A compatibility background-image arrow remains a second arrow even with appearance:none.
      await render('<span class="kit-field kit-select"><select style="background-image:linear-gradient(black,black)"><option>One</option></select><span class="kit-chevron"></span></span>')
      expect(Object.keys((await page.evaluate(anatomy.scanAnatomyPage)).doubleArrow)).not.toHaveLength(0)
      await render('<span class="kit-field kit-select"><select><option>One</option></select><span class="kit-chevron"></span></span><label>Feed rate</label><p data-id="abc" data-provenance="imported" data-schema-version="3">Ready</p>')
      for (const bag of Object.values(await page.evaluate(anatomy.scanAnatomyPage))) expect(bag).toEqual({})
      await page.setContent('<main>Missing New UI</main>')
      await expect(page.evaluate(anatomy.scanAnatomyPage)).rejects.toThrow('New UI root missing')
      await page.setContent('<main data-ui2><button><svg width="16" height="16"><path /></svg></button><button><span class="kit-icon" data-glyph="true"><svg width="16" height="16" /></span></button><button><svg class="ui2-icon" width="16" height="16" /></button></main>')
      const iconResult = await page.evaluate(census.scanPage, { surface: 'fixture', TYPE_SIZES: census.TYPE_SIZES, CONTROL_SIZES: census.CONTROL_SIZES, SIZE_OK: census.SIZE_OK, OLD_MARKERS: census.OLD_MARKERS, NEAR: census.NEAR }) as Findings
      expect(Object.values(iconResult.iconSource).reduce((n: number, hit: { n: number }) => n + hit.n, 0)).toBe(1)
    } finally { await browser.close() }
  })

  it.each([
    ['compatField', '<Select className="compat-select" />'],
    ['singleSelectSection', '<Section caption="Source"><PropRow label="Source"><Select /></PropRow></Section>'],
    ['repeatedCaption', '<Section caption={t("source")}><h3>{t("source")}</h3></Section>'],
    ['repeatedCaption', '<Section caption="Source"><Section caption="Source"><NumberField /></Section></Section>'],
    ['lowercaseLabel', '<PropRow label="feed rate"><NumberField /></PropRow>'],
    ['internalMetadata', '<div>Provenance: imported<p>{record.id}</p></div>'],
    ['internalMetadata', '<p>{record.provenance}</p>'],
    ['internalMetadata', '<p>{record.schemaVersion}</p>'],
    ['internalMetadata', '<p>{record.name || record.id}</p>'],
    ['internalMetadata', '<PropRow label={record.name || record.id}><ReadOnlyValue value={record.provenance} /></PropRow>'],
  ])('source lint rejects %s', (rule, source) => {
    const hits = lint.scanAnatomySource('fixture.tsx', source)
    expect(hits.some((h: { rule: string }) => h.rule === rule)).toBe(true)
    if (source.includes('Provenance:')) expect(hits.filter((h: { rule: string }) => h.rule === rule)).toHaveLength(2)
    const counts = gate.countHits(hits)
    expect(gate.compareGate({ counts: {} }, counts, false).some((h: { rule: string }) => h.rule === rule)).toBe(true)
  })

  it('permits multiple controls, sentence case, and metadata used as attributes', () => {
    expect(lint.scanAnatomySource('fixture.tsx', '<Section caption="Source"><PropRow label="Feed rate"><Select /><NumberField /></PropRow><p id={record.id} data-provenance={record.provenance}>Ready</p></Section>')).toEqual([])
    expect(lint.scanAnatomySource('fixture.tsx', '<Section caption="Slice"><Select /><Button label="Slice" /></Section>')).toEqual([])
  })

  it('style lint catches a second native arrow or border inside a kit field', () => {
    for (const css of ['.kit-select select { appearance: auto; }', '.kit-text input { border: 1px solid red; }', '.kit-select select { background-image: url(arrow.svg); }']) {
      expect(gate.scanText('fixture.css', css).some((h: { rule: string }) => h.rule === 'compatField')).toBe(true)
    }
    expect(gate.scanText('fixture.css', '.kit-select select { appearance: none; border: 0; background-image: none; }')).toEqual([])
  })

  it('fails closed when a route is missing or duplicated, even at the same total count', () => {
    const themes = ['dark'], sizes = [[1600, 1000]], inputs = ['mouse']
    const results = census.SURFACES.map((surface: string) => ({ surface, theme: 'dark', input: 'mouse', size: '1600x1000' }))
    expect(() => census.assertCoverage(results, themes, sizes, inputs)).not.toThrow()
    expect(() => census.assertCoverage(results.slice(1), themes, sizes, inputs)).toThrow('coverage mismatch')
    expect(() => census.assertCoverage([results[0], ...results.slice(0, -1)], themes, sizes, inputs)).toThrow('coverage mismatch')
  })

  it('registers the filesystem lint in the completion check for UI, kit and style edits', async () => {
    const { checkPlan } = await import(/* @vite-ignore */ new URL('../../../tools/check.mjs', import.meta.url).href)
    for (const file of ['src/ui2/example.tsx', 'src/components/kit/example.css', 'src/styles/app.css', 'tools/w5-gate.mjs']) {
      const plan = checkPlan(process.cwd(), { changed: [file], base: 'base', sha: 'head', clean: true })
      expect(plan.commands.find((c: { id: string }) => c.id === 'w5-standards')).toMatchObject({ skipped: false, args: ['tools/w5-gate.mjs'] })
    }
    const plan = checkPlan(process.cwd(), { changed: ['src/tests/example.test.ts'], base: 'base', sha: 'head', clean: true })
    expect(plan.commands.find((c: { id: string }) => c.id === 'w5-standards')).toMatchObject({ skipped: true })
  })
})
