import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { execFileSync } from 'node:child_process'
import { useCamStore } from '../../store'
import { resetDocumentHolder } from '../../doc/documentHolder'
import { BUILT_IN_DIALECTS, postProject, UCCNC_CONFIG, importPostFile, registerUserPostController, unregisterUserPostController } from '../../lib/post'
import type { PostConfig, PostResult } from '../../lib/post/types'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { ImportedGeometry, Operation, Project, Setup, ToolpathMove } from '../../types'
import type { GcodeDialect } from '../../lib/gcode/reader'
import { compareEvents, compareReadbackMoves, postReadback, readbackBudget, readbackProgram, type ReadbackEvent } from '../helpers/postReadback'
import { buildChamferSmartHeightIntent, buildVCarveSmartHeightIntent, buildPatternSmartHeightIntent, deriveChamferEdgeBindings } from '../../lib/cam/smartHeights'
import { legacyHeightIntentForOperation } from '../../lib/cam/heightIntent'
import { parameterDefaults } from '../../kernel/parameterDefaults'
import { evidenceOutDir } from '../helpers/evidenceScratch'
import { resolveFeedrates, applyResolvedMoveFeed } from '../../lib/cam/feedrates'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import { makeMachine, makeOp, makeStock, makeTool, makeWcs } from './helpers'

const OUT = evidenceOutDir('.test-scratch/src/tests/evidence/WO-3429')
const BASE = '08947667ced3a5b109c8d53666c0a084043b3be5'
const options = { mode: 'combined' as const, pauseBetweenSetups: false, baseName: 'readback', ext: 'nc' }
const rows: unknown[] = []
const negatives: unknown[] = []
let active: { onmessage: ((event: { data: WorkerResponseMsg }) => void) | null } | null = null
const workerSelf = { onmessage: null as ((event: { data: WorkerRequestMsg }) => Promise<void>) | null,
  postMessage: (data: WorkerResponseMsg) => active?.onmessage?.({ data }) }

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true })
  vi.stubGlobal('self', workerSelf)
  await import('../../lib/cam/toolpathWorker')
  vi.stubGlobal('Worker', class {
    onmessage: ((event: { data: WorkerResponseMsg }) => void) | null = null
    postMessage(data: WorkerRequestMsg) { active = this; void workerSelf.onmessage!({ data }) }
    terminate() { if (active === this) active = null }
  })
})
afterAll(() => {
  const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  writeFileSync(`${OUT}/measurements.json`, JSON.stringify({ source, base: BASE, rows, negatives }, null, 2) + '\n')
  vi.unstubAllGlobals()
})

const circle = Array.from({ length: 96 }, (_, i) => ({ x: 10 * Math.cos(i * Math.PI / 48), y: 10 * Math.sin(i * Math.PI / 48) }))
function geometry(): ImportedGeometry {
  return { id: 'circle', name: 'Analytic circle R10', filename: 'circle.dxf', type: 'curves_2d', format: 'dxf',
    loaded: true, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, stockId: 'stock', stockIdLocked: true,
    boundingBox: { min: { x: -10, y: -10, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 20, y: 20, z: 0 }, center: { x: 0, y: 0, z: 0 } },
    loops: [{ id: 'loop', type: 'contour', closed: true, points: circle, layerId: 'layer', area: Math.PI * 100 }],
    layers2d: [{ id: 'layer', name: 'Circle', color: '#fff', visible: true }],
  } as ImportedGeometry
}
async function generated(type: Operation['type'] = 'contour_2d', allowance = 0, over: Record<string, unknown> = {}): Promise<Project> {
  resetDocumentHolder()
  useCamStore.getState().newProject()
  const tool = makeTool({ diameter: 6, type: type === 'vcarve' ? 'v_bit' : type === 'chamfer' ? 'chamfer_mill' : type === 'thread_mill' ? 'thread_mill' : 'flat_end_mill', angleFromAxisDeg: 45, tipDiameter: 0, feedsAndSpeeds: { default: { rpm: 12000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 2, coolant: 'flood' } } })
  const params = { ...parameterDefaults[type], heightReference: 'stock_top', planeOffset: -2, threadDepth: 2, majorDiameter: 22, flatDepthMm: 1, geometryId: 'circle', loopIds: ['loop'], side: 'outer', direction: 'climb', tabs: false,
    geometrySource: 'loop', sortStrategy: 'none', cycleType: 'simple', peckDepth: 1, chipBreakRetract: 1, dwell: 0, retractMode: 'clearance', ...over }
  const op = makeOp({ id: type, name: type, type, status: 'pending', toolpathMoves: [], params })
  op.heights = { ...op.heights, clearanceHeight: 10, retractHeight: 5, feedHeight: 1, topHeight: 0, topHeightMode: 'absolute', bottomHeight: -2 }
  op.passes = { ...op.passes, stepdown: 1, stepover: 2, stockToLeave: allowance, finishPasses: 1 }
  op.linking = { ...op.linking, entryType: type === 'bore' ? 'ramp_helical' : 'plunge', leadInRadius: 0, leadOutRadius: 0 }
  op.smartHeight = smartHeightAuthorityFixture(type, { setupId: 'setup', heights: op.heights, params, geometryIds: ['circle'], stockId: 'stock' })
  const safetyIntent = legacyHeightIntentForOperation(op)
  if (type === 'vcarve') op.smartHeight = { kind: 'smart_v2', intent: buildVCarveSmartHeightIntent({ setupId: 'setup', safetyIntent, datumReference: 'stock_top', datumOffsetMm: 0, startDepthMm: 0, flatDepth: { kind: 'explicit', depthMm: 1 }, scope: { geometryIds: ['circle'], loopIds: ['loop'] } }) }
  if (type === 'pattern') op.smartHeight = { kind: 'smart_v2', intent: buildPatternSmartHeightIntent({ setupId: 'setup', safetyIntent, stockId: 'stock', depthMm: 0.15 }) }
  if (type === 'chamfer') {
    const derived = deriveChamferEdgeBindings([geometry()], ['loop'])
    if (!derived.ok) throw new Error(JSON.stringify(derived.refusals))
    op.smartHeight = { kind: 'smart_v2', intent: buildChamferSmartHeightIntent({ setupId: 'setup', safetyIntent, datumReference: 'stock_top', datumOffsetMm: 0, chamferWidthMm: 1, tipOffsetMm: 0, features: derived.bindings.map(b => ({ loopId: b.loopId, feature: b.feature, fingerprint: b.evidenceFingerprint })) }) }
  }
  const setup = { id: 'setup', name: 'Setup', wcs: { ...makeWcs(), stockId: 'stock' }, stock: makeStock(), notes: '', operations: [op] } as Setup
  const box = { min: { x: -20, y: -20, z: -10 }, max: { x: 20, y: 20, z: 0 }, size: { x: 40, y: 40, z: 10 }, center: { x: 0, y: 0, z: -5 } }
  useCamStore.setState(s => ({ toolLibrary: [tool], machineLibrary: [makeMachine()], toolpathBatch: null,
    project: { ...s.project, geometry: [geometry()], toolLibrary: [tool], setups: [setup], activeSetupId: 'setup',
      machine: makeMachine(), stocks: [{ id: 'stock', name: 'Stock', mode: 'explicit', bounds: box, position: box.min, fixtureOffset: 54 }] } }))
  await useCamStore.getState().computeOperationToolpath('setup', type)
  const state = useCamStore.getState()
  const fresh = state.project.setups[0].operations[0]
  expect(fresh.status, fresh.errorMessage).toBe('ready')
  expect(fresh.toolpathMoves!.length).toBeGreaterThan(2)
  return structuredClone({ ...state.project, toolLibrary: state.toolLibrary }) as Project
}
function cfg(base: PostConfig, units: 'mm' | 'inch'): PostConfig {
  return { ...base, format: { ...base.format, units, xyzDecimals: units === 'mm' ? 3 : 4, feedDecimals: units === 'mm' ? 1 : 3, lineNumbers: true, lineNumberStep: 7 } }
}
function posted(project: Project, config: PostConfig, extra: Partial<typeof options> = {}): PostResult {
  const result = postProject(project, project.setups, config, { ...options, ...extra })
  expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
  return result.combined!
}
function read(text: string, config: PostConfig) {
  // grblHAL shares the GRBL interpreter table; assert the emitted subset in its case.
  return readbackProgram(text, { dialect: (config.id === 'grblhal' ? 'grbl' : config.id) as GcodeDialect,
    sessionWcs: 'G54', initialPosition: { x: 0, y: 0, z: 10 }, workOffsets: { G54: { x: 0, y: 0, z: 0 }, G55: { x: 80, y: 0, z: 0 } } })
}
function check(project: Project, result: PostResult, config: PostConfig, label: string) {
  const start = performance.now()
  const decoded = read(result.gcode, config)
  const budget = readbackBudget(config.format.xyzDecimals, config.format.feedDecimals, config.format.units, config.options.arcTolerance ?? 0.05)
  expect((result.operationSpans ?? []).map(span => [span.setupId, span.opId])).toEqual(project.setups.flatMap(setup => setup.operations.filter(op => op.enabled).map(op => [setup.id, op.id])))
  const reports = []
  for (const span of result.operationSpans ?? []) {
    const setup = project.setups.find(s => s.id === span.setupId) ?? project.setups[0]
    const op = setup.operations.find(o => o.id === span.opId)!
    const feeds = resolveFeedrates(project.toolLibrary.find(t => t.id === op.toolId)!, op.feedrateOverride, project.machine.rapidRate)
    let expected = op.toolpathMoves!.map(raw => { const m = applyResolvedMoveFeed(raw, feeds); return ({ ...m, x: m.x - setup.wcs.origin.x, y: m.y - setup.wcs.origin.y, z: m.z - setup.wcs.origin.z,
      ...(m.cx === undefined ? {} : { cx: m.cx - setup.wcs.origin.x, cy: m.cy! - setup.wcs.origin.y }) }) })
    // Native G81 intentionally starts at Retract and rapids to R; the
    // published role=rapid feed is an expanded-cycle approach, not a cut.
    // This explicit expectation is derived from the cycle contract, not output.
    if (op.type === 'drill' && config.capabilities.cannedCycles) expected = expected.map((m, i) =>
      i === 0 ? { ...m, z: expected[expected.length - 2].z } : m.role === 'rapid' ? { ...m, type: 'rapid' as const, feed: undefined } : m)
    let actual = decoded.moves.filter((_, i) => decoded.moveLines[i] >= span.startLine && decoded.moveLines[i] <= span.endLine)
    // Only post-owned RAPID framing before/after the published endpoint can be
    // removed. Never remove a cut or seek an interior matching subpath.
    const near = (a: ToolpathMove, b: ToolpathMove) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= budget.pathMm
    while (actual.length && actual[0].type === 'rapid' && !near(actual[0], expected[0])) actual = actual.slice(1)
    while (actual.length && actual.at(-1)!.type === 'rapid' && !near(actual.at(-1)!, expected.at(-1)!)) actual = actual.slice(0, -1)
    if (op.type === 'drill' && !config.capabilities.cannedCycles) writeFileSync(`${OUT}/expanded-drill-${config.id}-${config.format.units}.json`, JSON.stringify({ expected, actual, text: result.gcode }, null, 2))
    const report = compareReadbackMoves(expected, actual, budget)
    reports.push({ opId: op.id, ...report })
  }
  expect(reports.length).toBeGreaterThan(0)
  rows.push({ label, config: config.id, units: config.format.units, budget, reports, checkerMs: performance.now() - start,
    processPeakRssKiB: process.resourceUsage().maxRSS, bytes: result.gcode.length, moves: decoded.moves.length })
  for (const report of reports) expect(report.issues, `${label} ${report.opId}: ${JSON.stringify(report)}`).toEqual([])
  return decoded
}

describe('WO-3429 final post readback', () => {
  it.each(BUILT_IN_DIALECTS.filter(c => c.builtin).flatMap(base => (['mm', 'inch'] as const).map(units => ({ base, units }))))(
    '$base.id $units analytic circle and stock allowance', async ({ base, units }) => {
      const project = await generated('contour_2d', 0.3)
      const config = cfg(base, units)
      const result = posted(project, config)
      writeFileSync(`${OUT}/${base.id}-${units}.nc`, result.gcode)
      const decoded = check(project, result, config, `${base.id}-${units}`)
      expect(decoded.moves.some(m => m.type === 'arc_cw' || m.type === 'arc_ccw')).toBe(true)
    })
  // D14 (Architect 11-12): an explicit constant Peck is native G83 motion, so the posted G83
  // (kept native, not expanded) reads back as the toolpath move for move.
  it.each(BUILT_IN_DIALECTS.filter(c => c.builtin && c.capabilities.cannedCycles))('explicit Peck posts native G83 matching its toolpath ($id)', async base => {
    const project = await generated('drill', 0, { cycleType: 'peck' })
    const config = cfg(base, 'mm')
    const result = posted(project, config)
    expect(result.gcode).toMatch(/\bG83\b/)
    check(project, result, config, `drill-peck-${base.id}-mm`)
  })
  it.each((['bore', 'drill', 'face', 'pocket_2d', 'adaptive_clearing_2d', 'thread_mill', 'engrave', 'vcarve', 'chamfer', 'pattern'] as const).flatMap(type =>
    BUILT_IN_DIALECTS.filter(c => c.builtin).flatMap(base => (['mm', 'inch'] as const).map(units => ({ type, base, units })))))('$type $base.id $units production family', async ({ type, base, units }) => {
    const project = await generated(type)
    const config = cfg(base, units)
    const result = posted(project, config)
    if (type === 'drill' && config.capabilities.cannedCycles) expect(result.gcode).toMatch(/G81/)
    if (type === 'bore') expect(project.setups[0].operations[0].toolpathMoves!.some(m => m.type === 'arc_ccw')).toBe(true)
    check(project, result, config, `${type}-${base.id}-${units}`)
  }, 60_000)
  it('compares the complete ordered event ledger with the authored contour contract', async () => {
    const project = await generated()
    const config = cfg(UCCNC_CONFIG, 'mm')
    const result = posted(project, config)
    const decoded = check(project, result, config, 'events')
    const path = project.setups[0].operations[0].toolpathMoves!
    const rapid = (m: { x: number; y: number; z: number }): ReadbackEvent => ({ kind: 'rapid', wcs: 'G54', x: m.x, y: m.y, z: m.z })
    const expected: ReadbackEvent[] = [
      { kind: 'work-offset', wcs: 'G54' }, { kind: 'tool-select', tool: 1 },
      { kind: 'spindle', on: true, direction: 'cw', rpm: 12000 },
      { kind: 'coolant', flood: true, mist: false, standardCode: 8 },
      rapid({ x: 0, y: 0, z: 10 }), ...path.filter(m => m.type === 'rapid').map(rapid),
      { kind: 'spindle', on: false }, { kind: 'coolant', flood: false, mist: false, standardCode: 9 },
      rapid({ ...path.at(-1)!, z: 10 }), { kind: 'program-end', code: 'M30' },
    ]
    writeFileSync(`${OUT}/events.json`, JSON.stringify({ expected, actual: decoded.events }, null, 2))
    expect(compareEvents(expected, decoded.events, 0.001)).toEqual([])
    const report = postReadback({ publishedMoves: path, finalText: result.gcode, options: { dialect: 'uccnc', sessionWcs: 'G54', initialPosition: { x: 0, y: 0, z: 10 } }, budget: readbackBudget(3, 1, 'mm', 0.05), expectedEvents: expected })
    expect(report.issues).toEqual([])
  })
  it.each(['removed cut', 'extra cut', 'reversed arc', 'altered feed', 'changed work offset', 'lost stop'])(
    'negative control: %s fails its intended assertion', async mutation => {
      const project = await generated()
      const config = cfg(UCCNC_CONFIG, 'mm')
      if (mutation === 'lost stop') {
        project.setups[0].machineActions = [{ id: 'inspect', kind: 'operator_stop', name: 'Inspect', enabled: true, afterOpId: 'contour_2d', message: 'Inspect the cut' }]
        config.options = { ...config.options, operatorStopMacro: undefined }
      }
      const control = posted(project, config)
      const original = read(control.gcode, config)
      let text = control.gcode
      // Since WO-1 arcs (83c665889) an entry ramp posts as a helical arc, so an arc can carry the
      // only F word before a straight feed. Keep it: the cut is removed, the program still reads.
      if (mutation === 'removed cut') text = text.split('\n').map(line => /\bI-?[\d.]+.*\bJ-?[\d.]+/.test(line) ? line.match(/\bF[\d.]+/)?.[0] ?? '' : line).join('\n')
      if (mutation === 'extra cut') {
        const at = original.moves.findIndex(m => m.type === 'arc_cw' || m.type === 'arc_ccw')
        const prev = original.moves[at - 1]
        text = text.replace(/^(.*\bG2\b.*)$/m, `G1 X50 Y50 Z${prev.z} F1000\nG1 X${prev.x} Y${prev.y} Z${prev.z} F1000\n$1`)
        control.operationSpans = control.operationSpans!.map(span => ({ ...span, endLine: span.endLine + 2 }))
      }
      if (mutation === 'reversed arc') text = text.replace(/\bG2\b/, 'G3')
      if (mutation === 'altered feed') text = text.replace('F1000', 'F500')
      if (mutation === 'changed work offset') text = text.replace('G54', 'G55')
      if (mutation === 'lost stop') {
        expect(control.gcode).toMatch(/\bM0\b/)
        text = control.gcode.replace(/^.*\bM0\b.*$/m, '')
      }
      // Owner 2026-10-31 / rule 7: this mutation removes the entire cut; the reader rejects the empty path first.
      const intended = mutation === 'removed cut' ? 'path empty' : mutation === 'changed work offset' || mutation === 'lost stop' ? 'events' : mutation === 'altered feed' ? 'ordered feed' : 'ordered path deviation'
      let failure = ''
      try {
        if (intended === 'events') {
          const expected = mutation === 'lost stop' ? read(control.gcode, config).events : original.events
          expect(compareEvents(expected, read(text, config).events, 0.001), 'events').toEqual([])
        } else check(project, { ...control, gcode: text }, config, `negative ${mutation}`)
      } catch (error) { failure = String(error) }
      expect(failure).toContain(intended)
      negatives.push({ mutation, intended, outcome: 'failed intended assertion', failure })
      writeFileSync(`${OUT}/negative-${mutation.replaceAll(' ', '-')}.nc`, text)
    })
  // Spec H3 / ADR-0040: archived saved paths are not a current CAM contract.
  // Current generated dialect/family readback cases above remain covered.

  it('posts selected operations and two setups in combined and separate modes', async () => {
    const original = await generated()
    const second = structuredClone(original.setups[0])
    second.id = 'setup2'; second.name = 'Second setup'; second.wcs.id = 'wcs2'
    second.wcs.stockId = 'stock2'; second.wcs.fixtureOffset = 55; second.wcs.origin.x = 80
    const op = second.operations[0]
    op.id = 'second-contour'; op.toolId = 't2'; op.params = { ...op.params, geometryId: 'circle2' }
    op.smartHeight = smartHeightAuthorityFixture('contour_2d', { setupId: second.id, stockId: 'stock2', heights: op.heights, params: op.params, geometryIds: ['circle2'] })
    const tool2 = { ...original.toolLibrary[0], id: 't2', toolNumber: 2 }
    const geo2 = { ...geometry(), id: 'circle2', stockId: 'stock2', position: { x: 80, y: 0, z: 0 } }
    const stock2 = structuredClone(original.stocks![0]); stock2.id = 'stock2'; stock2.fixtureOffset = 55
    stock2.bounds.min.x += 80; stock2.bounds.max.x += 80; stock2.bounds.center.x += 80; stock2.position.x += 80
    useCamStore.setState({ project: { ...original, geometry: [...original.geometry, geo2], stocks: [...original.stocks!, stock2], setups: [...original.setups, second] }, toolLibrary: [...original.toolLibrary, tool2] })
    await useCamStore.getState().computeOperationToolpath('setup', 'contour_2d')
    await useCamStore.getState().computeOperationToolpath(second.id, op.id)
    const state = useCamStore.getState()
    const project = structuredClone({ ...state.project, toolLibrary: state.toolLibrary }) as Project
    expect(project.setups[1].operations[0].status).toBe('ready')
    const config = cfg(UCCNC_CONFIG, 'mm')
    const combined = postProject(project, project.setups, config, { ...options, pauseBetweenSetups: true })
    expect(combined.ok, JSON.stringify(combined.diagnostics)).toBe(true)
    const decoded = check(project, combined.combined!, config, 'two setups combined')
    expect(decoded.events.filter(e => e.kind === 'tool-change').map(e => e.tool)).toEqual([2])
    expect(decoded.events.filter(e => e.kind === 'pause')).toHaveLength(1) // setup M0; M6 supplies the tool-change stop
    expect(decoded.events.filter(e => e.kind === 'work-offset').map(e => e.wcs)).toEqual(['G54', 'G55', 'G55'])
    const separate = postProject(project, project.setups, config, { ...options, mode: 'separate' })
    expect(separate.ok, JSON.stringify(separate.diagnostics)).toBe(true)
    expect(separate.files).toHaveLength(2)
    separate.files!.forEach((file, i) => check({ ...project, setups: [project.setups[i]] }, file.result, config, `separate ${i}`))
    const selected = postProject(project, project.setups, config, { ...options, selectedOpIds: { setup: [], setup2: [op.id] } })
    expect(selected.ok, JSON.stringify(selected.diagnostics)).toBe(true)
    check({ ...project, setups: [project.setups[1]] }, selected.combined!, config, 'selected second operation')
  })
  it('reads final vendor word transforms, sequence numbers and context envelopes', async () => {
    const project = await generated()
    const imported = importPostFile(readFileSync('src/tests/post/fixtures/wo2292/router-mm.pp', 'utf8'), 'router-mm.pp')
    expect(imported.ok).toBe(true)
    if (!imported.ok) throw new Error(imported.error)
    const registered = registerUserPostController(imported.config)
    try {
      const config = cfg(registered, 'mm')
      const result = posted(project, config)
      expect(result.gcode).toMatch(/M13 S12000/)
      expect(result.gcode).toMatch(/M18/)
      expect(result.gcode).toMatch(/^N/)
      expect(() => read(result.gcode, config)).toThrow('dialect "vendor-import" is not recognised')
      rows.push({ label: 'imported vendor final text', status: 'NOT RUN', reason: 'interpreter refuses vendor-import dialect before its registered word table; final M13/M18/N words confirmed only, no equivalence verdict' })
    } finally { unregisterUserPostController(registered.id) }
    const config = cfg(UCCNC_CONFIG, 'mm')
    const result = postProject(project, project.setups, config, { ...options, programContext: true })
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
    expect(result.combined!.programContextEnvelope?.included).toBe(true)
    check(project, result.combined!, config, 'context envelope')
  })

})
