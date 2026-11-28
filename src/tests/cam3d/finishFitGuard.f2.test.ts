// F2 import guard (TOOLPATH-CORE seam 4 Fit; the boundary.wo2904 pattern): fitFinishFeedRuns in smoothPath.ts is the
// ONE finishing fit. The mask primitive behind it may be imported only by the Fit service, and the finishes that still
// thin on their own are named here with the item that moves them to the service. A new consumer fails this guard.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const rel = (path: string) => relative(root, path).split(sep).join('/')
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(dir, entry.name)
    if (entry.isDirectory()) return path.endsWith(`${sep}tests`) ? [] : files(path)
    return /\.[cm]?tsx?$/.test(path) && !/\.d\.ts$/.test(path) ? [path] : []
  })
}
/** Named imports per importing file, keyed by the resolved module (repo-relative, no extension). */
function namedImports(path: string): Array<{ module: string; names: string[] }> {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const out: Array<{ module: string; names: string[] }> = []
  ts.forEachChild(source, node => {
    if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) return
    const spec = node.moduleSpecifier.text
    if (!spec.startsWith('.')) return
    const module = rel(resolve(dirname(path), spec)).replace(/\.[cm]?tsx?$/, '')
    const names: string[] = []
    if (ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) for (const e of bindings.elements) names.push((e.propertyName ?? e.name).text)
      if (bindings && ts.isNamespaceImport(bindings)) names.push('*')
    } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const e of node.exportClause.elements) names.push((e.propertyName ?? e.name).text)
    } else names.push('*')
    out.push({ module, names })
  })
  return out
}

const FIT_SERVICE = 'src/cam3d/rough/smoothPath'
const THINNING = 'src/cam3d/strategies/simplifyFinishPass'
/** The finishes that call THE finishing fit. */
const FIT_CONSUMERS = new Set(['src/cam3d/strategies/parallel.ts', 'src/cam3d/strategies/pencil/index.ts'])
/** Finish code that still thins with the legacy primitives, and the item that moves it to the Fit service. */
const LEGACY: Record<string, string> = {
  'src/cam3d/strategies/scallop/index.ts': 'moves to the Fit service in F1c (Scallop owns scallop/index.ts)',
  'src/cam3d/strategies/scallop/thinSupportedMoves.ts': 'Scallop\'s own surface-checked thinning, a copy of the Fit service; replaced by fitFinishFeedRuns in F1c',
  'src/cam3d/strategies/adaptiveProtect.ts': 'moves to the Fit service in F2 (adaptive protect)',
  'src/cam3d/strategies/simplifyLevelPass.ts': 'moves to the Fit service in F2 (Waterline levels, with the XY arc fit)',
}

describe('F2 finishing fit import guard', () => {
  const edges = files(resolve(root, 'src')).flatMap(path => namedImports(path).map(e => ({ file: rel(path), ...e })))

  it('only the Fit service imports the thinning mask primitive', () => {
    const users = edges.filter(e => e.module === THINNING && (e.names.includes('simplifyFinishPassKeep') || e.names.includes('*'))).map(e => e.file)
    expect(users).toEqual(['src/cam3d/rough/smoothPath.ts'])
  })

  it('every caller of the finishing fit is a named finish', () => {
    const users = new Set(edges.filter(e => e.module === FIT_SERVICE && e.names.includes('fitFinishFeedRuns')).map(e => e.file))
    expect([...users].sort()).toEqual([...FIT_CONSUMERS].sort())
  })

  it('no file outside the Fit service and the named legacy finishes thins finish passes on its own', () => {
    const legacyNames = ['simplifyFinishPass', 'thinIrFeedRuns', 'FINISH_CHORD_BELOW_MM', '*']
    const users = new Set(edges.filter(e => e.module === THINNING && e.names.some(n => legacyNames.includes(n))).map(e => e.file))
    users.delete('src/cam3d/rough/smoothPath.ts')
    const unnamed = [...users].filter(file => !(file in LEGACY))
    expect(unnamed, 'a new finish must call fitFinishFeedRuns (smoothPath.ts), not the legacy thinning').toEqual([])
    // A legacy entry that no longer thins on its own must be deleted from LEGACY (it moved to the service).
    const moved = Object.keys(LEGACY).filter(file => !users.has(file))
    expect(moved, 'moved to the Fit service: remove from LEGACY').toEqual([])
  })

  it('a finish that calls the fit no longer thins on its own', () => {
    for (const file of FIT_CONSUMERS) {
      const thins = edges.some(e => e.file === file && e.module === THINNING && e.names.some(n => ['simplifyFinishPass', 'thinIrFeedRuns'].includes(n)))
      expect(thins, `${file} calls fitFinishFeedRuns and still thins by itself`).toBe(false)
    }
  })
})
