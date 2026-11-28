// One hover delay, one tooltip: owner 11-05 ("one change in one file").
// TOOLTIP_DELAY_MS in the kit tooltip is the only hover-delay number; every hint is a kit Tooltip
// or a data-tooltip (read by the one ThemedTooltip / root delegate), never a native title bubble.
// The rule is by syntax, not a file list: a title prop on a native element, or a title set on an
// element from code, fails. Exceptions by rule: SVG <title>, an iframe's accessible name, and
// native option popups, which cannot host the kit tooltip. WO-3390's disabled-option hints are
// covered by kitInputs.wo3278.test.tsx (f31d897bd5). Component titles are headings, not tooltips.
import { describe, expect, it } from 'vitest'
import ts from 'typescript'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOTS = ['src/ui2', 'src/components']
const EXEMPT_TAGS = new Set(['iframe', 'title', 'option'])

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name).replaceAll('\\', '/')
    if (e.isDirectory()) files(p, ext, out)
    else if (ext.test(e.name)) out.push(p)
  }
  return out
}

function tooltipTitles(file: string): string[] {
  const src = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const at = (n: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`
  const visit = (n: ts.Node): void => {
    // <button title=...>: a title prop on a lower-case (native) tag
    if (ts.isJsxAttribute(n) && n.name.getText() === 'title') {
      const tag = (n.parent.parent as ts.JsxOpeningLikeElement).tagName.getText()
      // The kit Select uses native option hints (SelectOption.hint); browser
      // option popups cannot host the kit tooltip. Keep this exception at that seam.
      const kitOption = file === 'src/components/kit/inputs/parts.tsx' && tag === 'option'
      // B2 scoped exception (Architect 11-13, 545f8b29b3): the Start window's two title lines stay
      // until the owner reviews the kit Tooltip change; the eslint rule carries the same exception.
      const startWindowB2 = file === 'src/ui2/home/StartWindow.tsx' && (tag === 'span' || tag === 'small')
      // A line the lint rule waives (eslint-disable-next-line liencam-ui/no-title-tooltip) is
      // counted by the ui-debt ratchet instead; one check per rule.
      const line = sf.getLineAndCharacterOfPosition(n.getStart()).line
      const waived = /eslint-disable-next-line liencam-ui\/no-title-tooltip/.test(src.split('\n')[line - 1] ?? '')
      if (/^[a-z]/.test(tag) && !EXEMPT_TAGS.has(tag) && !kitOption && !startWindowB2 && !waived) found.push(`${at(n)} <${tag} title>`)
    }
    // el.setAttribute('title', ...) and el.title = ...
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'setAttribute') {
      const first = n.arguments[0]
      if (first && ts.isStringLiteralLike(first) && first.text === 'title') found.push(`${at(n)} setAttribute('title')`)
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'title') found.push(`${at(n)} .title =`)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return found
}

describe('tooltips: one kit mechanism, one delay', () => {
  it('no native title tooltip in src/ui2 or src/components (.tsx)', () => {
    const hits = ROOTS.flatMap(r => files(r, /\.tsx$/)).flatMap(tooltipTitles)
    expect(hits).toEqual([])
  })

  it('TOOLTIP_DELAY_MS is the only hover-delay number', () => {
    const kit = readFileSync('src/components/kit/surfaces/tooltip.tsx', 'utf8')
    expect(kit).toMatch(/export const TOOLTIP_DELAY_MS = 1000\b/)
    // any other constant named like a hover/show/tooltip delay must not hold its own number
    const second = ROOTS.flatMap(r => files(r, /\.tsx?$/)).filter(f => !f.endsWith('kit/surfaces/tooltip.tsx')).flatMap(f => {
      const text = readFileSync(f, 'utf8')
      return [...text.matchAll(/\b(?:const|let)\s+((?:SHOW|HOVER|TOOLTIP|TIP|OPEN)\w*DELAY\w*)\s*(?::\s*number\s*)?=\s*(\d[\d_.]*)/g)]
        .map(m => `${f}: ${m[1]} = ${m[2]}`)
    })
    expect(second).toEqual([])
  })

  it('the only app root uses the kit delegate and its delay', () => {
    const root = readFileSync('src/ui2/Ui2Root.tsx', 'utf8')
    const kit = readFileSync('src/components/kit/surfaces/tooltip.tsx', 'utf8')
    expect(root).toContain('useTooltipDelegate()')
    expect(kit).toContain('TOOLTIP_DELAY_MS')
  })
})
