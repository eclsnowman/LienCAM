import { editOperationField } from '../support/newUiOperation'
import { OperationPropertiesCard } from '../../ui2/operation-card'
// @vitest-environment jsdom
//
// G10 follow-up, the Architect's conditions on #529 (editStoredOperation sends the Setup with a
// stored edit, as the old Properties panel does):
// 1. The same Finish depth edit through the old panel and through the card stores the same
//    operation, its Smart Height formula included, for each 3D finishing pass.
// 2. Operations nobody edited keep their stored bytes and post the same G-code through all five
//    shipping posts, before and after a card Finish depth edit in the same setup.
// 3. Every other edit through editStoredOperation is unchanged: for every schema row of every
//    operation type, the edit with the Setup gives the same patch as the edit without it, except
//    the five finishing passes' Finish depth (the one row that reads the Setup).
//    The callers of editStoredOperation: OperationCard's rename (key 'name', returns before any
//    schema edit), OperationCard's row onChange (every row), and the Toolpath view's Stepdown,
//    Stock to leave and Finish depth arrows (DepthArrow.tsx); all go through the one patch above.
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { ImportedGeometry, Operation, ResolvedHeightSnapshotV1, Setup, Tool, ToolpathMove } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'
import { stampGenerationCurrent } from '../post/helpers'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { useCamStore } = await import('../../store')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const smartHeights = await import('../../lib/cam/smartHeights')
const { editStoredOperation } = await import('../../store/slices/toolpaths')
const { applyEdit, readValues } = await import('../../lib/opschema')
const { allSchemas } = await import('../../lib/opschema/schemas')
const { BUILT_IN_DIALECTS, postProject } = await import('../../lib/post')

const SETUP_ID = 'setup-1'
const GEO_ID = 'geo-solid-1'
const TOOL_ID = 'tool-ball-6'

const tool = {
  id: TOOL_ID, name: 'Ball 6mm', type: 'ball_end_mill', diameter: 6, toolNumber: 1,
  fluteLength: 20, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2,
  feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000, stepover: 0.4 } },
} as unknown as Tool

const snapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  machine: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  intent: defaultHeightIntent(),
  dependencyIds: [GEO_ID],
}

const solid = {
  id: GEO_ID, name: 'Widget', type: 'mesh', format: 'stl', loaded: true,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
} as unknown as ImportedGeometry

type Finishing = 'parallel_3d' | 'waterline_3d' | 'scallop_3d' | 'steep_shallow_3d' | 'pencil_3d'
const FINISHING: readonly Finishing[] = ['parallel_3d', 'waterline_3d', 'scallop_3d', 'steep_shallow_3d', 'pencil_3d']
const BUILD: Record<Finishing, typeof smartHeights.buildParallel3dSmartIntent> = {
  parallel_3d: smartHeights.buildParallel3dSmartIntent,
  waterline_3d: smartHeights.buildWaterline3dSmartIntent,
  scallop_3d: smartHeights.buildScallop3dSmartIntent,
  steep_shallow_3d: smartHeights.buildSteepShallow3dSmartIntent,
  pencil_3d: smartHeights.buildPencil3dSmartIntent,
}

function setupOf(operations: Operation[]): Setup {
  const wcs = {
    id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
  }
  return { id: SETUP_ID, name: 'Setup 1', wcs, stock: null, operations, notes: '' } as unknown as Setup
}

function seed(operations: Operation[], activeOperationId?: string): void {
  act(() => {
    useCamStore.setState((s) => ({
      toolLibrary: [tool],
      computeOperationToolpath: vi.fn(),
      previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, operation: Operation) => smartHeightPlanFixture(operation, snapshot)),
      project: { ...s.project, geometry: [solid], setups: [setupOf(operations)], activeSetupId: SETUP_ID, ...(activeOperationId ? { activeOperationId } : {}) },
      viewer: { ...s.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null },
    } as never))
  })
}

/** A saved finishing pass, with or without a height intent of its own (without one, a Finish depth
 *  edit re-authors from the Setup default) and with or without a Finish depth already. */
function saved(type: Finishing, opts: { intent: boolean; finishDepth?: number }): Operation {
  const heights = {
    clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 2, feedHeight: 0.5,
    topHeight: 0, topHeightMode: 'stock_top', bottomHeight: -5, bottomHeightMode: 'absolute',
    ...(opts.intent ? { heightIntent: defaultHeightIntent() } : {}),
  }
  return {
    id: `op-${type}`, name: type, type, toolId: TOOL_ID, enabled: true, status: 'ready',
    geometrySelections: [GEO_ID],
    passes: { stepdown: 2, stepover: 3, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: {},
    heights,
    params: { stepover: 0.7, stepdown: 1, tolerance: 0.02, ...(opts.finishDepth !== undefined ? { finishDepth: opts.finishDepth } : {}) },
    smartHeight: { kind: 'smart_v2', intent: BUILD[type]({ setupId: SETUP_ID, geometryIds: [GEO_ID], safetyIntent: defaultHeightIntent(), finishDepthMm: opts.finishDepth }) },
    resolvedHeights: snapshot,
  } as unknown as Operation
}

const ops = () => useCamStore.getState().project.setups[0].operations
/** What the screen sets beside the edit (status, the cleared toolpath, the outdated reason). */
const SCREEN = new Set(['status', 'toolpathMoves', 'computeTimeMs', 'estimatedCutTimeMs', 'resolvedHeights', 'generationFingerprint', 'errorMessage', 'diagnostics', 'outdatedReason'])
const storedBytes = (op: Operation) => JSON.stringify(Object.fromEntries(Object.entries(op).filter(([k]) => !SCREEN.has(k)).sort(([a], [b]) => a.localeCompare(b))))


afterEach(cleanup)
beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  act(() => { useCamStore.getState().closeModal() })
})

describe('#529 condition 1: the old panel and the card store the same Finish depth edit', () => {
  for (const type of FINISHING) {
    for (const opts of [{ intent: true }, { intent: false }, { intent: true, finishDepth: 5 }, { intent: false, finishDepth: 5 }]) {
      for (const typed of ['3.5', '']) {
        if (typed === '' && opts.finishDepth === undefined) continue
        it(`${type}, ${opts.intent ? 'own height intent' : 'Setup default'}, from ${opts.finishDepth ?? 'blank'} to ${typed || 'blank'}`, () => {
          const before = saved(type, opts)
          seed([before], before.id)
          render(createElement(OperationPropertiesCard))
          editOperationField(type, 'params.finishDepth', typed === '' ? null : Number(typed))
          const fromPanel = structuredClone(ops()[0])
          cleanup()
          expect(storedBytes(fromPanel), 'the panel edit changed something').not.toBe(storedBytes(before))

          seed([before], before.id)
          expect(editStoredOperation(SETUP_ID, before.id, 'params.finishDepth', typed === '' ? null : Number(typed))).toBeUndefined()
          const fromCard = ops()[0]
          expect(JSON.stringify(fromCard.smartHeight)).toBe(JSON.stringify(fromPanel.smartHeight))
          expect(JSON.stringify(fromCard.params)).toBe(JSON.stringify(fromPanel.params))
          expect(storedBytes(fromCard)).toBe(storedBytes(fromPanel))
        })
      }
    }
  }
})

/** The cut the posts read, from the operation's own machine planes. */
function movesFor(op: Operation): ToolpathMove[] {
  const { clearance, feed, bottom } = op.resolvedHeights!.machine
  const z = Math.max(bottom, feed - 1)
  return [
    { type: 'rapid', x: 2, y: 2, z: clearance }, { type: 'rapid', x: 2, y: 2, z: feed },
    { type: 'linear', x: 2, y: 2, z, feedRate: 400 }, { type: 'linear', x: 18, y: 2, z, feedRate: 1200 },
    { type: 'linear', x: 18, y: 18, z, feedRate: 1200 }, { type: 'rapid', x: 18, y: 18, z: clearance },
  ] as unknown as ToolpathMove[]
}

/** One operation's program through each shipping post. */
function posted(op: Operation): string[] {
  const ready = { ...structuredClone(op), status: 'ready', toolpathMoves: [] } as Operation
  const state = useCamStore.getState()
  const project = { ...state.project, setups: [setupOf([ready])], toolLibrary: state.toolLibrary }
  stampGenerationCurrent(project as never, project.setups[0], ready, tool)
  ready.toolpathMoves = movesFor(ready)
  return BUILT_IN_DIALECTS.filter(d => d.builtin !== false).map(dialect => {
    const out = postProject(project as never, project.setups, dialect, { mode: 'separate', pauseBetweenSetups: false, baseName: 'g10', ext: 'nc' })
    return `${dialect.id}\n${out.ok ? (out.files ?? []).map(f => f.result.gcode).join('\n') : `REFUSED ${out.diagnostics.map(d => d.code).join(',')}`}`
  })
}

describe('#529 condition 2: operations nobody edited keep their bytes and their G-code', () => {
  it('a card Finish depth edit on one pass leaves the other passes in the setup byte-identical, through all five posts', () => {
    const all = FINISHING.map((t, i) => saved(t, { intent: i % 2 === 0, finishDepth: i < 2 ? 4 : undefined }))
    seed(all)
    expect(BUILT_IN_DIALECTS.filter(d => d.builtin !== false).map(d => d.id)).toEqual(['uccnc', 'grbl', 'grblhal', 'linuxcnc', 'generic'])
    const others = ops().filter(o => o.type !== 'parallel_3d')
    const bytesBefore = others.map(o => JSON.stringify(o))
    const gcodeBefore = others.map(o => posted(o))
    for (const programs of gcodeBefore) expect(programs.every(p => !p.includes('REFUSED')), programs.filter(p => p.includes('REFUSED')).join('; ')).toBe(true)

    expect(editStoredOperation(SETUP_ID, 'op-parallel_3d', 'params.finishDepth', 2.5)).toBeUndefined()
    expect(ops().find(o => o.type === 'parallel_3d')!.params.finishDepth).toBe(2.5)
    const after = ops().filter(o => o.type !== 'parallel_3d')
    // A later pass machines what the earlier ones leave (earlier-material replay), so the edit marks it
    // outdated, naming the edited pass. That is the only change: every other stored byte is the same.
    for (const o of after) expect(o.outdatedReason, o.type).toEqual({ kind: 'earlier-changed', operationName: 'parallel_3d' })
    const unflagged = (o: object) => { const { status: _s, errorMessage: _e, outdatedReason: _r, ...rest } = o as Record<string, unknown>; return JSON.stringify(rest) }
    expect(after.map(unflagged)).toEqual(bytesBefore.map(b => unflagged(JSON.parse(b) as object)))
    expect(after.map(o => posted(o))).toEqual(gcodeBefore)
  })
})

describe('#529 condition 3: every other stored edit is unchanged by the Setup', () => {
  it('for every row of every operation type, the patch with the Setup is the patch without it, but Finish depth on the five finishing passes', () => {
    seed([])
    const setup = useCamStore.getState().project.setups[0]
    const differs: string[] = []
    let rows = 0
    for (const [type, schema] of allSchemas()) {
      const op = { ...saved('parallel_3d', { intent: true, finishDepth: 4 }), id: `op-${type}`, type } as unknown as Record<string, unknown>
      let values: Record<string, unknown>
      try { values = readValues(schema, op as never) } catch { values = {} }
      for (const decl of schema.params) {
        const current = values[decl.key] ?? decl.default ?? null
        const tries = typeof current === 'number' ? [current, current + 1.5] : [current]
        for (const v of tries) {
          const edit = (context: object) => { try { return JSON.stringify(applyEdit(schema, op as never, decl.key, v as never, context)) } catch (e) { return `threw ${String(e)}` } }
          rows++
          if (edit({ setupId: SETUP_ID }) !== edit({ setupId: SETUP_ID, setup })) differs.push(`${type} ${decl.key}`)
        }
      }
    }
    expect(rows).toBeGreaterThan(200)
    // P1 D10 (e97f000dee): picking another Source solid re-authors the Smart Height scope from the
    // Setup, as a Finish depth edit does, on the same five finishing passes.
    expect([...new Set(differs)].sort()).toEqual(FINISHING.flatMap(t => [`${t} params.finishDepth`, `${t} geometrySelections`]).sort())
  })
})
