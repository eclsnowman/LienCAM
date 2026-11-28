// F2-2D import guard (TOOLPATH-CORE seam 4 Fit; the finishFitGuard.f2 pattern): fitPlanarFeedRuns in smoothPath.ts is
// the ONE 2D fit, called once on the worker's single response path. The arc-fit primitives (src/lib/post/arcfit) are
// imported only by the Fit service and the post; no 2D strategy fits on its own. A new consumer fails this guard.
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
    const module = rel(resolve(dirname(path), spec)).replace(/\.[cm]?tsx?$/, '').replace(/\/index$/, '')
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
const WORKER = 'src/lib/cam/toolpathWorker.ts'
const ARCFIT = 'src/lib/post/arcfit'

describe('F2-2D planar fit import guard', () => {
  const edges = files(resolve(root, 'src')).flatMap(path => namedImports(path).map(e => ({ file: rel(path), ...e })))

  it('the worker is the one caller of the planar fit', () => {
    const users = new Set(edges.filter(e => e.module === FIT_SERVICE && (e.names.includes('fitPlanarFeedRuns') || e.names.includes('*'))).map(e => e.file))
    expect([...users]).toEqual([WORKER])
  })

  it('no file outside the Fit service and the post imports the arc-fit primitives', () => {
    const users = new Set(edges.filter(e => e.module === ARCFIT || e.module.startsWith(`${ARCFIT}/`)).map(e => e.file))
    const outside = [...users].filter(file => file !== `${FIT_SERVICE}.ts` && !file.startsWith('src/lib/post/'))
    expect(outside, 'a 2D operation must take its arcs from fitPlanarFeedRuns (smoothPath.ts), not fit on its own').toEqual([])
  })

  it('the tangent fit itself is called only inside the Fit service', () => {
    const users = edges.filter(e => e.module === FIT_SERVICE && e.names.includes('fitTangentRuns')).map(e => e.file)
    expect(users).toEqual([])
  })

  it('the worker fits once, first, for exactly Pocket, Contour and Face (2D Adaptive keeps its own smoothAdaptiveIr until board #14)', () => {
    const text = readFileSync(resolve(root, WORKER), 'utf8')
    expect(text.match(/fitPlanarFeedRuns\(/g)).toHaveLength(1)
    const set = /PLANAR_FIT_REQUESTS[^=]*=\s*new Set\(\[([^\]]*)\]\)/.exec(text)
    expect(set?.[1].split(',').map(s => s.trim().replace(/'/g, '')).sort()).toEqual(
      ['COMPUTE_CONTOUR', 'COMPUTE_FACE', 'COMPUTE_POCKET'])
    // First: on the strategy's own moves, before the travel floor and every guard after it.
    const fit = text.indexOf('fitPlanarFeedRuns(built')
    expect(fit).toBeGreaterThan(text.indexOf('const built = await build(payload'))
    expect(fit).toBeLessThan(text.indexOf('enforceOperationTravel(fitted'))
    expect(text.indexOf('enforceOperationTravel(fitted')).toBeLessThan(text.indexOf('trimToolpathToToolReach('))
  })
})
