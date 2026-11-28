import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import * as sharedDefaults from '../../kernel/parameterDefaults'
import { parameterSchema } from '../../kernel/schema'
import * as adaptiveAdapter from '../../cam3d/integration/adaptive3dOperation'
import * as parallelAdapter from '../../cam3d/integration/parallel3dOperation'
import * as waterlineAdapter from '../../cam3d/integration/waterline3dOperation'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { OPERATION_REGISTRY, operationTypes } from '../../kernel/registry'
import { OPERATION_MANIFEST } from '../../lib/cam/operationManifest'
import { createHeadlessPlanner, createOperation } from '../../kernel/headless'
import { validateOperation, type KnowledgeDeclaration } from '../../kernel/validation'
import { parameterDefaults, defaultHeights, defaultPasses, defaultLinking } from '../../kernel/parameterDefaults'
import { defaultHeightIntent } from '../../lib/cam/heightIntent'
import type { KernelPlan, PlanningInput } from '../../kernel/planning'
import type { OperationType } from '../../types'

const before = JSON.parse(readFileSync(fixturePath('src/tests/fixtures/WO-2905/defaults-before.json'), 'utf8'))
// Spec H3/L7: inert selectors are removed; floor-hop default comes from the shared table.
delete before.shared.defaultLinking.retractType
delete before.shared.defaultLinking.transitionType
before.shared.defaultLinking.floorHopMm = 0.3
const withUndefined = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, entry) => entry === undefined ? { $undefined: true } : entry))
// Defaults the operator changed on purpose after the WO-2905 record was taken. Everything else stays pinned.
// WO-3330 (Operator 2026-10-31): "Make Clear all stock the default" - adaptive_3d roughing scope.
const deliberateDefaultChanges: Partial<Record<string, Record<string, unknown>>> = {
  // Spec section 7 / #904: Auto is the authored default, selecting pecks for deep holes.
  drill: { cycleType: 'auto' },
  // Owner 2026-11-12, spec T5: raster finishing defaults to zigzag.
  parallel_3d: { direction: 'zigzag' },
  // The owner 11-18, card Q-STEEP-AND-SHALLOW-SPLIT-STEEP-FR-1795050222342 ("45 degrees", 42c5a298c): the split
  // is 45 degrees from horizontal by default. Was 30.
  steep_shallow_3d: { direction: 'zigzag', thresholdDeg: 45 },
  // Owner 11-13 Q10 (spec OP-ADAPTIVE-3D, FD6): 25 % of D is the adaptive default, as in 2D; never a cap.
  adaptive_3d: { useStockBoundary: true, stepover: 0.25 },
  // WO-3354 (Operator 2026-11-01, "the helix should continue some degree past"): a new declared thread_mill
  // field. Unset means the automatic top overrun, max(1 x pitch, 0.5 mm) past the thread top, capped at Feed/Retract.
  thread_mill: { topOverrun: { $undefined: true } },
  // Owner 11-07, shared entry/exit round 2 (#628, 8a6b8c1c29a): new
  // Contours and Chamfers use clear-space entry; Chamfer tip offset is 0.5 mm.
  contour_2d: { entryPolicy: 'clear_space' },
  // Owner 11-25 (P7-21 card): a new Chamfer picks its own tip offset (Auto); 0.5 stays the typed fallback.
  chamfer: { entryPolicy: 'clear_space', tipOffset: 0.5, tipOffsetAuto: true },
  // Owner 11-18 12:24Z, spec ST8 (#1271/#1316): new declared Scallop field "Skip rough-finished areas",
  // off by default ("By default it recuts it and there's a setting to allow you to skip it").
  scallop_3d: { skipRoughFinished: false },
}
for (const [type, change] of Object.entries(deliberateDefaultChanges)) Object.assign(before.defaults[type], change)
// P1 D22 (#954): targetEngagement/maxEngagement were dead (byte-identical moves at every value) and are removed (ADR-0040).
delete before.defaults.adaptive_clearing_2d.targetEngagement
delete before.defaults.adaptive_clearing_2d.maxEngagement

describe('WO-2905 registry and defaults parity', () => {
  it('keeps the legacy manifest on the same registry instance', () => {
    expect(OPERATION_MANIFEST).toBe(OPERATION_REGISTRY)
    // WO-3001 added 'pattern' after the WO-2905 defaults record was taken.
    expect(operationTypes).toHaveLength(17)
    expect([...operationTypes].sort()).toEqual([...Object.keys(before.defaults), 'pattern'].sort())
    expect(defaultHeights.heightIntent).toEqual(defaultHeightIntent())
    expect(withUndefined({ defaultHeights, defaultPasses, defaultLinking })).toEqual(before.shared)
  })
  it.each(Object.keys(before.defaults) as OperationType[])('%s preserves every old default and absent/undefined field', type => {
    expect(withUndefined(parameterDefaults[type])).toEqual(before.defaults[type])
    expect(withUndefined(OPERATION_REGISTRY[type].schema().defaults)).toEqual(before.defaults[type])
    const row = OPERATION_REGISTRY[type]
    expect(row.id).toBe(type)
    expect(row.featureTypes.length).toBeGreaterThan(0)
    expect(row.toolTypes.length).toBeGreaterThan(0)
    expect(row.knowledge.required.length).toBeGreaterThan(0)
  })
  it('declares family-specific Auto-Plan tool/role/rest metadata', () => {
    expect(OPERATION_REGISTRY.pencil_3d.toolTypes).toEqual(['ball_end_mill'])
    expect(OPERATION_REGISTRY.chamfer.toolTypes).toContain('countersink')
    expect(OPERATION_REGISTRY.engrave.toolTypes).toContain('v_bit')
    expect(OPERATION_REGISTRY.drill.role).toBe('drilling')
    expect(OPERATION_REGISTRY.contour_2d.restLeft).toContain('reserved tabs')
    expect(OPERATION_REGISTRY.face.featureTypes).toContain('stock-top')
  })
  it('creates isolated nested defaults while preserving explicit overrides', () => {
    const identity = { id: 'op', name: 'Carve', toolId: 'T1' }
    const first = createOperation('vcarve', identity)
    const second = createOperation('vcarve', identity)
    ;(first.params.flatClearing as { stepoverMm: number }).stepoverMm = 9
    first.heights.heightIntent!.bottom.offset = -99
    expect(second.params.flatClearing).toEqual({ mode: 'vbit', stepoverMm: 0.5 })
    expect(second.heights.heightIntent!.bottom.offset).toBe(-5)
    const custom = createOperation('vcarve', identity, { params: { startDepthMm: 3, flatDepthMm: 2 } })
    expect(custom.params).toMatchObject({ startDepthMm: 3, flatDepthMm: 2, tolerance: 0.01 })
  })
  it('declares the different dimensions of the planar and 3D helix and stepover', () => {
    expect(OPERATION_REGISTRY.adaptive_3d.schema().fields.stepover).toMatchObject({ unit: 'fraction', max: 1 })
    expect(OPERATION_REGISTRY.adaptive_3d.schema().fields.helixDiameter.unit).toBe('mm')
    expect(OPERATION_REGISTRY.adaptive_clearing_2d.schema().fields.helixDiameter.unit).toBe('percent')
    expect(OPERATION_REGISTRY.steep_shallow_3d.schema().fields.thresholdDeg).toMatchObject({ min: 0, max: 90, outsideRange: 'clamp' })
  })
})

const closed: KnowledgeDeclaration = { required: ['planar-contours'], optional: ['stock-state'], closedRegions: true }
describe('WO-2905 one validation contract', () => {
  it('proceeds with required knowledge and absent optional extras silently', () => {
    expect(validateOperation(closed, { operationName: 'Pocket', available: ['planar-contours'] }))
      .toEqual({ status: 'PROCEED', usableFeatures: [], omittedFeatures: [], messages: [] })
  })
  it('mentions absent optional stock only if the caller asked for the stock extra', () => {
    expect(validateOperation(closed, { operationName: 'Pocket', available: ['planar-contours'], requestedOptional: ['stock-state'] }))
      .toMatchObject({ status: 'PROCEED', messages: ['Pocket: continuing without stock-state extras.'] })
  })
  it('degrades to the usable region, naming the omitted open chain', () => {
    expect(validateOperation(closed, { operationName: 'Pocket', available: ['planar-contours'], features: [
      { name: 'Boss', closed: true }, { name: 'Front edge', closed: false },
    ] })).toEqual({ status: 'DEGRADE', usableFeatures: ['Boss'], omittedFeatures: ['Front edge'],
      messages: ['Pocket: planning usable regions; omitting open chains Front edge.'] })
  })
  it('does not discard an open contour from a route that can cut it', () => {
    expect(validateOperation({ ...closed, closedRegions: false }, { operationName: 'Trace', available: ['planar-contours'], features: [{ name: 'Front edge', closed: false }] }))
      .toMatchObject({ status: 'PROCEED', usableFeatures: ['Front edge'], messages: [] })
  })
  it('rejects a surface-height Z mode on 2D input without substituting parameter depth', () => {
    expect(validateOperation(closed, { operationName: 'Trace surface', zMode: 'surface-height', available: ['planar-contours'] }))
      .toMatchObject({ status: 'REJECT', messages: ['Trace surface: cannot plan without surface-height.'] })
  })
  it('rejects only when no usable closed region remains', () => {
    expect(validateOperation(closed, { operationName: 'Pocket', available: ['planar-contours'], features: [{ name: 'Front edge', closed: false }] }))
      .toMatchObject({ status: 'REJECT', usableFeatures: [], omittedFeatures: ['Front edge'] })
  })
})

describe('WO-2905 headless adapter contract (not engine toolpath evidence)', () => {
  it.each(operationTypes)('creates, validates and dispatches %s on current with no DOM', async type => {
    expect(typeof document).toBe('undefined')
    expect(typeof window).toBe('undefined')
    const result = { moves: [], computeTimeMs: 0 } as unknown as KernelPlan
    const current = vi.fn(async (_input: PlanningInput) => result)
    const api = createHeadlessPlanner(current)
    const operation = api.create(type, { id: type, name: type, toolId: 'T1' })
    const input = { operation } as PlanningInput
    expect(api.validate(type, { operationName: type, available: OPERATION_REGISTRY[type].knowledge.required }).status).toBe('PROCEED')
    expect(await api.plan(input)).toBe(result)
    expect(current).toHaveBeenCalledExactlyOnceWith(input)
  })
  it('does not send a mismatched family to an adapter', () => {
    expect(() => OPERATION_REGISTRY.face.plan({ operation: { type: 'drill' } } as PlanningInput, vi.fn()))
      .toThrow('Planner face received drill')
  })
})



describe('WO-2905 shared 3D adapter policy preserves old reader behavior', () => {

  it('exposes and enforces the distinct slope endpoints and fallback/clamp policies', () => {
    expect(parameterSchema('waterline_3d').fields.minSlopeDeg).toMatchObject({ max: 90, exclusiveMax: true })
    expect(parameterSchema('parallel_3d').fields.maxSlopeDeg).toMatchObject({ max: 90, exclusiveMin: true })
    expect(waterlineAdapter.readWaterlineParams({ minSlopeDeg: 90 }).minSlopeDeg).toBe(0)
    expect(parallelAdapter.readParallel3dParams({ maxSlopeDeg: 90 }).maxSlopeDeg).toBe(90)
    expect(adaptiveAdapter.readAdaptive3dParams({ stepover: 1.1 }).stepover).toBe(sharedDefaults.DEFAULT_ADAPTIVE3D_PARAMS.stepover)
    expect(parameterSchema('waterline_3d').fields.stockToLeave.outsideRange).toBe('clamp')
  })
})
