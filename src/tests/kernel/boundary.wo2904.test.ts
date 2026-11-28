import { readFileSync, readdirSync } from 'node:fs'
import { resolve, relative, dirname, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(dir, entry.name)
    return entry.isDirectory() ? files(path) : /\.[cm]?tsx?$/.test(path) ? [path] : []
  })
}
function imports(path: string, text = readFileSync(path, 'utf8')): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text)
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const arg = node.arguments[0]
      if (arg && ts.isStringLiteral(arg)) found.push(arg.text)
      else found.push('<nonliteral-import>')
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}
const pure = new Set(['src/types', 'src/lib/cam/types', 'src/lib/cam/heightIntent', 'src/lib/cam/stockCuttingRoles', 'src/lib/post/index', 'src/lib/geometry/coordinateFrames', 'src/lib/cam/generationVariant'])
// Posix form on every platform: Windows path.relative gives src\kernel\..., which never matched 'src/kernel/' (audit 10-17).
const rel = (path: string) => relative(root, path).split(sep).join('/')
const schemaAdapters = new Set(['adaptive3d', 'parallel3d', 'waterline3d', 'steepShallow3d', 'rest3d', 'pencil3d', 'scallop3d']
  .map(stem => `src/cam3d/integration/${stem}Operation.ts`))
// P1-C (#877, spec L7): src/kernel/linking/standoffs is a dependency-free leaf table (one clearance per purpose)
// that every emitter reads, so any engine file may import it.
// Owner 11-13 NO AUTO-PLUNGE (BINDING): src/kernel/entry/fallback is the one shared entry fallback order
// (helix, ramp, side, void) and skip line every entry site reads. WO-3031 keeps kernel/entry free of
// operator text, so engines read it through src/kernel/notices/entryReport (spec E-NOTICE), a leaf whose
// only import is that fallback, like standoffs.
// P1-T2 (Architect 11-12): the shared load-feed pass is a leaf too; the 3D worker's adapter runs it
// where the rough's starting stock lives (the 2D worker reaches it as dispatch).
// P1-T2: the shared load-feed pass. pocket2d reads only LOAD_FEED_FLOOR, to place a helix floor
// turn where the first cut out of the bore would stay over the T2 bar at the pass's floor (#956).
const loadFeedConsumers = new Set(['src/cam3d/worker/loadFeed3d.ts', 'src/lib/cam/pocket2d.ts'])
// Spec T2 chipload / FD9-FD10 (Owner 11-13; Architect gate 11-13): the shared chip-feed pass and the kernel's
// chip model, the same grant as the load-feed pass.
const chipFeedConsumers = new Set(['src/cam3d/worker/loadFeed3d.ts', 'src/lib/cam/ballChipFeed.ts', 'src/lib/cam/loadFeedProbe.ts'])
const chipModelConsumers = new Set(['src/lib/cam/loadFeedProbe.ts', 'src/lib/cam/shapedChip.ts'])
const schemaModules = new Set(['src/kernel/parameterDefaults', 'src/kernel/parameterTypes', 'src/kernel/schema'])
// Reviewed geometry-facade edges (WO-2996, WO-2998): these engine files may import the
// facade index only, never a geometry submodule, the planners or any other kernel module.
const geometryFacadeConsumers = new Set(['src/lib/cam/contour2d.ts', 'src/cam3d/rough/cutRegion.ts'])
// Owner 2026-11-08 C10a: medial consolidation authorizes these public-facade
// edges. Keep numerical submodules and planners private to the kernel.
const medialFacadeConsumers = new Set(['src/lib/cam/vcarve2d/index.ts', 'src/lib/cam/vcarve2d/medialAxis.ts'])
// Reviewed policy-record edge (WO-3018): the adaptive engine reads its numbers from the
// kernel's pure policy record and may import nothing else of the kernel.
const adaptivePolicyConsumer = (path: string) => rel(path).startsWith('src/lib/cam/adaptiveClearing2d/engine/') || rel(path) === 'src/cam3d/strategies/adaptiveRough.ts'
// Owner 2026-11-19: the method selector is a leaf configuration record.
const adaptiveModeConsumers = new Set([
  'src/lib/cam/adaptiveClearing2d/engine/boundaryReturn.ts',
  'src/lib/cam/adaptiveClearing2d/engine/index.ts',
  'src/lib/cam/adaptiveClearing2d/engine/processFeature.ts',
  'src/lib/cam/adaptiveClearing2d/engine/repositionTime.ts',
  'src/lib/cam/loadFeedProbe.ts', 'src/cam3d/integration/adaptive3dOperation.ts',
  'src/cam3d/rough/emit.ts', 'src/cam3d/rough/engineEntry.ts',
  'src/cam3d/rough/pathEngagement.ts', 'src/cam3d/rough/smoothPath.ts',
  'src/cam3d/rough/wallCleanup.ts', 'src/cam3d/strategies/adaptiveRough.ts',
  'src/cam3d/worker/dispatcher.ts',
])
// P4-77: exact edges implementing TOOLPATH-SPEC L7 (shared link toolbox),
// DI3 / MD-71 (material-side direction), and T2 (shared Proof load steps).
// These grants are consumer + module pairs, never a kernel subtree waiver.
const sharedKernelEdges: Readonly<Record<string, readonly string[]>> = {
  'src/lib/cam/adaptiveClearing2d/engine/emit.ts': ['linking/detachedLink', 'linking/ir', 'linking/runtime', 'linking/adaptive',
    // Owner C10a / P1-104, spec L7: the narrow repair reuses shared tangent geometry and its length bound.
    'linking/tangentTransition', 'linking/linkPhase', 'linking/tangentLink'],
  'src/lib/cam/adaptiveClearing2d/engine/index.ts': ['linking/adaptive'],
  'src/lib/cam/adaptiveClearing2d/engine/loopbackFillet.ts': ['linking/adaptive/loopbackAcceptance'],
  'src/lib/cam/adaptiveClearing2d/engine/processFeature.ts': ['linking/adaptive/arc', 'linking/adaptive'],
  'src/lib/cam/adaptiveClearing2d/engine/repositionTime.ts': ['linking/adaptive'],
  'src/lib/cam/adaptiveClearing2d/engine/wallCleanLoop.ts': ['linking/adaptive/loopback'],
  'src/lib/cam/face2d/index.ts': ['direction/service'],
  'src/lib/cam/pocket2d.ts': ['direction/service'],
  'src/cam3d/rough/pathEngagement.ts': ['proof/loadSteps'],
  'src/cam3d/strategies/adaptiveRough.ts': ['proof/loadSteps'],
}
function violations(path: string, text?: string): string[] {
  const kernel = rel(path).startsWith('src/kernel/')
  // WO-2905 owns the compatibility manifest; engines still cannot import planners.
  const schemaAdapter = schemaAdapters.has(rel(path))
  const registryExport = rel(path) === 'src/lib/cam/operationManifest.ts'
  // WO-2944: the toolpath worker is the old/new switch (dispatch, not an engine) and may reach the kernel directly.
  const kernelDispatch = rel(path) === 'src/lib/cam/toolpathWorker.ts'
  const geometryConsumer = geometryFacadeConsumers.has(rel(path))
  const medialConsumer = medialFacadeConsumers.has(rel(path))
  const policyConsumer = adaptivePolicyConsumer(path)
  return imports(path, text).filter(specifier => {
    const target = rel(resolve(dirname(path), specifier)).replace(/\.(ts|tsx)$/, '')
    if (!kernel && specifier.startsWith('.') && sharedKernelEdges[rel(path)]?.some(module => target === `src/kernel/${module}`)) return false
    return kernel
      ? !(specifier.startsWith('.') && (target.startsWith('src/kernel/') || pure.has(target)))
      : (target.startsWith('src/kernel/') && !kernelDispatch && !((registryExport && target === 'src/kernel/registry') || (schemaAdapter && schemaModules.has(target)) || (geometryConsumer && target === 'src/kernel/geometry') || (medialConsumer && target === 'src/kernel/medial') || (policyConsumer && target === 'src/kernel/ops/adaptive/policy') || (adaptiveModeConsumers.has(rel(path)) && target === 'src/kernel/ops/adaptive/mode') || target === 'src/kernel/linking/standoffs' || target === 'src/kernel/notices/entryReport' || (loadFeedConsumers.has(rel(path)) && target === 'src/kernel/estimators/loadFeed') || (chipFeedConsumers.has(rel(path)) && target === 'src/kernel/estimators/chipFeed') || (chipModelConsumers.has(rel(path)) && target === 'src/kernel/estimators/cuttingLoad'))) || /(?:^|\/)kernel\//.test(specifier) && !specifier.startsWith('.')
  })
}

describe('WO-2904 engine import boundary', () => {
  it('allows the kernel only explicit pure modules and its own files', () => {
    expect(files(resolve('src/kernel')).flatMap(path => violations(path))).toEqual([])
  })
  it('rejects a deliberate current-engine import (negative control)', () => {
    for (const [consumer, modules] of Object.entries(sharedKernelEdges)) {
      for (const module of modules) {
        // An approved leaf never grants its caller a planner, a sibling
        // module, or the same edge to an unrelated engine.
        const specifier = relative(dirname(resolve(consumer)), resolve(`src/kernel/${module}`)).split(sep).join('/')
        expect(violations(resolve(consumer), `import '${specifier}'`)).toEqual([])
        const absolute = resolve(`src/kernel/${module}`).split(sep).join('/')
        expect(violations(resolve(consumer), `import '${absolute}'`)).toEqual([absolute])
        expect(violations(resolve(consumer), `import '${specifier}/unreviewed'`)).toEqual([`${specifier}/unreviewed`])
        const other = resolve('src/lib/cam/negative-control.ts')
        const ungranted = relative(dirname(other), resolve(`src/kernel/${module}`)).split(sep).join('/')
        expect(violations(other, `import '${ungranted}'`)).toEqual([ungranted])
      }
    }
    expect(violations(resolve('src/lib/cam/negative-control.ts'), "import '../../kernel/planning'"))
      .toEqual(['../../kernel/planning'])
    expect(violations(resolve('src/lib/cam/operationManifest.ts'), "export * from '../../kernel/registry'")).toEqual([])
    expect(violations(resolve('src/lib/cam/operationManifest.ts'), "export * from '../../kernel/planning'"))
      .toEqual(['../../kernel/planning'])
    expect(violations(resolve('src/lib/cam/negative-control.ts'), "import '../../kernel/registry'"))
      .toEqual(['../../kernel/registry'])
    expect(violations(resolve('src/cam3d/integration/parallel3dOperation.ts'), "export { readParallel3dParams } from '../../kernel/schema'" )).toEqual([])
    expect(violations(resolve('src/cam3d/integration/parallel3dOperation.ts'), "import '../../kernel/planning'" )).toEqual(['../../kernel/planning'])
    expect(violations(resolve('src/cam3d/integration/otherOperation.ts'), "import '../../kernel/schema'" )).toEqual(['../../kernel/schema'])
    expect(violations(resolve('src/lib/cam/contour2d.ts'), "import { createGeometryService } from '../../kernel/geometry'")).toEqual([])
    expect(violations(resolve('src/cam3d/rough/cutRegion.ts'), "import { cam3dAdapter } from '../../kernel/geometry'")).toEqual([])
    expect(violations(resolve('src/lib/cam/contour2d.ts'), "import { faceAdapter } from '../../kernel/geometry/adapters'"))
      .toEqual(['../../kernel/geometry/adapters'])
    expect(violations(resolve('src/lib/cam/contour2d.ts'), "import '../../kernel/planning'")).toEqual(['../../kernel/planning'])
    expect(violations(resolve('src/lib/cam/drill2d.ts'), "import '../../kernel/geometry'")).toEqual(['../../kernel/geometry'])
    expect(violations(resolve('src/cam3d/rough/emit.ts'), "import '../../kernel/geometry'")).toEqual(['../../kernel/geometry'])
    expect(violations(resolve('src/kernel/negative-control.ts'), "export * from '../store'"))
      .toEqual(['../store'])
  })
  it('allows the adaptive engine the policy record only (WO-3018)', () => {
    const engine = resolve('src/lib/cam/adaptiveClearing2d/engine/processFeature.ts')
    expect(violations(engine, "import { ADAPTIVE_POLICY } from '../../../../kernel/ops/adaptive/policy'")).toEqual([])
    expect(violations(engine, "import { createAdaptivePlanner } from '../../../../kernel/ops/adaptive'"))
      .toEqual(['../../../../kernel/ops/adaptive'])
    expect(violations(engine, "import '../../../../kernel/planning'")).toEqual(['../../../../kernel/planning'])
    expect(violations(engine, "import '../../../../kernel/ops/adaptive/mode'")).toEqual([])
    expect(violations(resolve('src/lib/cam/drill2d.ts'), "import '../../kernel/ops/adaptive/mode'"))
      .toEqual(['../../kernel/ops/adaptive/mode'])
    expect(violations(resolve('src/lib/cam/pocket2d.ts'), "import '../../kernel/ops/adaptive/policy'"))
      .toEqual(['../../kernel/ops/adaptive/policy'])
    expect(violations(resolve('src/kernel/ops/adaptive/policy.ts'), "import '../../../lib/cam/adaptiveClearing2d/engine'"))
      .toEqual(['../../../lib/cam/adaptiveClearing2d/engine'])
  })
  it('allows only the two V-carve consumers to reach the public medial facade', () => {
    for (const path of medialFacadeConsumers) {
      expect(violations(resolve(path), "import '../../../kernel/medial'")).toEqual([])
      expect(violations(resolve(path), "import '../../../kernel/medial/construct'")).toEqual(['../../../kernel/medial/construct'])
      expect(violations(resolve(path), "import '../../../kernel/planning'")).toEqual(['../../../kernel/planning'])
    }
    expect(violations(resolve('src/lib/cam/drill2d.ts'), "import '../../kernel/medial'")).toEqual(['../../kernel/medial'])
  })
})

// WO-3020: the kernel heights service is called by no app path until a family switches (P6).
describe('WO-3020 kernel heights service has no app caller', () => {
  it('no file under src outside the service and src/tests imports src/kernel/heights', () => {
    const callers = files(resolve('src'))
      .filter(path => !rel(path).startsWith('src/kernel/heights/') && !rel(path).startsWith('src/tests/'))
      .flatMap(path => imports(path)
        .filter(specifier => specifier.startsWith('.') && rel(resolve(dirname(path), specifier)).startsWith('src/kernel/heights'))
        .map(specifier => `${rel(path)} -> ${specifier}`))
    expect(callers).toEqual([])
    // Negative control: a store import of the service is seen.
    expect(imports(resolve('src/store/negative-control.ts'), "import { createHeightsService } from '../kernel/heights'")
      .filter(specifier => rel(resolve(resolve('src/store'), specifier)).startsWith('src/kernel/heights'))).toEqual(['../kernel/heights'])
  })
})
