// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { useCamStore } from '../../store'
import { OBJECT_COMMANDS } from '../../ui2/context-menu/objectCommands'
import { operationSelection, selectOperationRange, clearOperationSelection } from '../../ui2/toolpath/operationSelection'
import { buildFaceSmartHeightIntent } from '../../lib/cam/smartHeights'
import { transferredGeometryError } from '../../lib/project/setupTransfer'
import { makeOp, makeStock, makeTool, makeWcs } from '../post/helpers'
import { stampSmartHeightAuthority } from '../helpers/smartHeightAuthorityFixture'
import type { ImportedGeometry, PhysicalStock, Setup } from '../../types'
import type { ObjectCommandContext } from '../../ui2/registry/types'

const state = () => useCamStore.getState()
const stock = (id: string, x: number, top: number): PhysicalStock => ({
  id, name: id, mode: 'explicit', position: { x, y: 0, z: 0 },
  bounds: { min: { x, y: 0, z: 0 }, max: { x: x + 60, y: 40, z: top }, size: { x: 60, y: 40, z: top }, center: { x: x + 30, y: 20, z: top / 2 } },
} as PhysicalStock)
const setup = (id: string, stockId: string, x: number, z: number): Setup => ({
  id, name: id, notes: '', stock: makeStock(), operations: [],
  wcs: makeWcs({ id: `wcs-${id}`, stockId, origin: { x, y: 0, z }, fixtureOffsetOwner: 'setup' }),
})

function seed() {
  const a = setup('First setup', 'stock-a', 0, 5), b = setup('Second setup', 'stock-b', 200, 8)
  const face = makeOp({ id: 'face', name: 'Face top', type: 'face', params: {
    geometryId: '__stock__', loopIds: [], boundarySource: 'stock', stockOffset: 0,
    boundaryContainment: 'outside', avoidanceLoopIds: [], pattern: 'zigzag',
    passAngle: 0, direction: 'both_ways', fromOtherSide: false, passExtension: 0,
    chipThinning: false, bothSidesPerLevel: false, finishPass: false, entryType: 'plunge',
    leadInRadius: 0, leadOutRadius: 0, keepToolDown: false, maxStayDownDistance: 0,
    extendBeforeRetract: false, transition: 'direct', tolerance: 0.05,
  }, smartHeight: { kind: 'smart_v2', intent: buildFaceSmartHeightIntent({
    setupId: a.id, mode: 'explicit_depth', explicitTargetWcsMm: 10, stockId: 'stock-a',
    safetyIntent: { clearance: { reference: 'wcs_plane', offset: 60, provenance: 'default' },
      retract: { reference: 'wcs_plane', offset: 55, provenance: 'default' },
      feed: { reference: 'wcs_plane', offset: 50, provenance: 'default' } },
  }) }, generationFingerprint: 'old-result', computeTimeMs: 123, estimatedCutTimeMs: 456 })
  const contour = stampSmartHeightAuthority(makeOp({ id: 'contour', geometrySelections: ['outline'],
    params: { geometryId: 'drawing', loopIds: ['outline'] } }), { setupId: a.id, geometryIds: ['drawing'] })
  a.operations = [face, contour]
  const drawing = { id: 'drawing', name: 'Drawing', format: 'dxf', type: 'curves_2d', loaded: true,
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 0 }, size: { x: 20, y: 20, z: 0 }, center: { x: 10, y: 10, z: 0 } },
    filename: 'drawing.dxf', stockId: 'stock-a', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    loops: [{ id: 'outline', layerId: 'drawing-layer', area: 400, closed: true, type: 'contour', points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] }],
  } as ImportedGeometry
  const destinationDrawing: ImportedGeometry = { ...drawing, id: 'destination-drawing', stockId: 'stock-b',
    position: { x: 200, y: 0, z: 0 }, loops: drawing.loops!.map(loop => ({ ...loop, id: 'destination-outline' })) }
  // A manual work origin still cuts the stock of its explicitly linked part.
  b.wcs.originBinding = { kind: 'manual' }
  b.partLinks = [{ id: 'destination-link', partId: destinationDrawing.id, partKind: 'geometry',
    pose: { position: destinationDrawing.position, rotation: destinationDrawing.rotation }, turn: 'none' }]
  useCamStore.setState(s => ({ project: { ...s.project, id: 'p7-8', geometry: [drawing, destinationDrawing],
    setups: [a, b], activeSetupId: a.id, activeOperationId: face.id, beds: undefined,
    stocks: [stock('stock-a', 0, 20), stock('stock-b', 200, 40)], nests: [],
    workholding: { definitions: [], instances: [] },
    sceneStock: { ...s.project.sceneStock, mode: 'fixed', fixedStocks: [] },
  }, toolLibrary: [makeTool()], projectHistory: [], projectFuture: [], toolpathBatch: null }))
  return { a, b, face, contour }
}
const operationContext = (setupId: string, operationId: string): ObjectCommandContext =>
  ({ workspace: 'toolpath', target: { kind: 'operation', setupId, operationId } })
const command = (id: string) => OBJECT_COMMANDS.find(c => c.id === id)!
const choices = (id: string, ctx: ObjectCommandContext) => command(id).submenu!(ctx)
const findSetup = (id: string) => state().project.setups.find(s => s.id === id)!

afterEach(() => { clearOperationSelection(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('context menus copy and move selected operations, regenerate in the target frame, and retain missing picks', async () => {
  const { a, b, face, contour } = seed()
  const requests: Array<{ type: string; payload: { heights: Record<string, number>; wcsOrigin: { x: number; z: number }; params: Record<string, unknown> } }> = []
  vi.stubGlobal('Worker', class {
    onmessage: ((event: MessageEvent) => void) | null = null
    onerror = null
    postMessage(data: typeof requests[number]) {
      requests.push(data)
      queueMicrotask(() => this.onmessage?.({ data: { type: 'TOOLPATH_COMPLETE', moves: [], computeTimeMs: 1 } } as MessageEvent))
    }
    terminate() {}
  })
  expect(command('operation.copyToSetup'), 'operation context menu offers Copy to setup').toBeDefined()
  // Copy takes an authored snapshot even while the source is generating.
  useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(setup => setup.id === a.id
    ? { ...setup, operations: setup.operations.map(op => op.id === face.id ? { ...op, status: 'computing' } : op) } : setup) } }))
  const ctx = operationContext(a.id, face.id)
  expect(choices('operation.copyToSetup', ctx).map(c => c.id)).toEqual([b.id])
  choices('operation.copyToSetup', ctx)[0].run()
  const copy = findSetup(b.id).operations[0]
  expect(copy.id).not.toBe(face.id)
  expect(copy.status).toBe('pending')
  expect(copy.toolpathMoves).toBeUndefined()
  expect(copy.generationFingerprint).toBeUndefined()
  expect(copy.computeTimeMs).toBeUndefined()
  expect(JSON.stringify(copy.smartHeight)).toContain(b.id)
  expect(JSON.stringify(copy.smartHeight)).toContain('stock-b')
  expect(findSetup(a.id).operations).toHaveLength(2)
  await state().computeOperationToolpath(b.id, copy.id)
  expect(requests, findSetup(b.id).operations.find(op => op.id === copy.id)?.errorMessage).toHaveLength(1)
  expect(requests[0].type).toBe('COMPUTE_FACE')
  // Stock B top 40 - destination Z0 8 = WCS 32; authored end remains WCS 10.
  expect(requests[0].payload.heights).toMatchObject({ topHeight: 32, bottomHeight: 10 })
  expect(requests[0].payload.wcsOrigin).toMatchObject({ x: 200, z: 8 })

  useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(setup => setup.id === a.id
    ? { ...setup, operations: setup.operations.map(op => op.id === face.id ? { ...op, status: 'ready' } : op) } : setup) } }))
  selectOperationRange(a.id, contour.id, true)
  expect(operationSelection(a.id, face.id)).toEqual([face.id, contour.id])
  choices('operation.moveToSetup', ctx)[0].run()
  expect(findSetup(a.id).operations).toHaveLength(0)
  expect(findSetup(b.id).operations.map(op => op.id)).toEqual([copy.id, face.id, contour.id])
  const missing = findSetup(b.id).operations.find(op => op.id === contour.id)!
  expect(missing.geometrySelections).toEqual(['outline'])
  expect(missing.params.geometryId).toBe('drawing')
  expect(missing.status).toBe('error')
  expect(missing.errorMessage).toContain('Missing geometry')
  expect(state().project.activeSetupId).toBe(b.id)
  await state().computeOperationToolpath(b.id, contour.id)
  expect(requests).toHaveLength(1)
  expect(findSetup(b.id).operations.find(op => op.id === contour.id)!.errorMessage).toContain('Missing geometry')
  state().undo()
  expect(findSetup(a.id).operations.map(op => op.id)).toEqual([face.id, contour.id])

  // A setup on the same stock can retain the exact picks, with independent editable settings.
  const same = { ...a, id: 'same-stock', operations: [] }
  useCamStore.setState(s => ({ project: { ...s.project, setups: [...s.project.setups, same] } }))
  clearOperationSelection()
  choices('operation.copyToSetup', operationContext(a.id, contour.id)).find(c => c.id === same.id)!.run()
  const rebound = findSetup(same.id).operations[0]
  expect(rebound.status).toBe('pending')
  expect(transferredGeometryError(state().project, findSetup(same.id), rebound)).toBeUndefined()
  expect(rebound.geometrySelections).toEqual(contour.geometrySelections)
  expect(rebound.params).not.toBe(contour.params)
})

it('setup Duplicate offers both offset choices and copies operations, folders, links, actions and fixture scope independently', () => {
  const { a, face, contour } = seed()
  const folder = { id: 'folder', name: 'Roughing' }
  const paired = { ...contour, params: { ...contour.params, sourceOperationId: face.id }, folderId: folder.id }
  useCamStore.setState(s => ({ project: { ...s.project, setups: [{ ...a, operations: [{ ...face, status: 'computing' }, paired],
    operationFolders: [folder], machineActions: [{ id: 'stop', kind: 'operator_stop', name: 'Stop', enabled: true, afterOpId: face.id, message: '' }] }, s.project.setups[1]],
    beds: [{ id: 'bed', name: 'Bed', setupIds: [a.id, s.project.setups[1].id], tableItemIds: [] }],
    workholding: { definitions: [], instances: [{ id: 'clamp', definitionId: 'clamp-def', definitionRevision: 1,
      setupScope: { kind: 'setups', setupIds: [a.id] }, worldPose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, jointValuesMm: {} }] },
  } }))
  const ctx: ObjectCommandContext = { workspace: 'setup', target: { kind: 'setup', setupId: a.id } }
  expect(command('setupRow.duplicate'), 'setup context menu offers Duplicate').toBeDefined()
  const entries = choices('setupRow.duplicate', ctx)
  expect(entries.map(c => c.label)).toEqual(['Keep G54', 'Next free offset (G55)'])
  entries.find(c => c.id === 'next')!.run()
  const copy = state().project.setups.at(-1)!
  expect(copy.id).not.toBe(a.id)
  expect(copy.wcs).toMatchObject({ fixtureOffset: 55, label: 'G55', fixtureOffsetOwner: 'setup' })
  expect(copy.wcs.id).not.toBe(a.wcs.id)
  expect(copy.operations).toHaveLength(2)
  expect(copy.operations.every(op => op.status === 'pending' && op.toolpathMoves === undefined)).toBe(true)
  expect(copy.operations[1].params.sourceOperationId).toBe(copy.operations[0].id)
  expect(copy.operations[1].folderId).toBe(copy.operationFolders![0].id)
  expect(copy.operations[1].folderId).not.toBe(folder.id)
  expect(copy.machineActions![0].afterOpId).toBe(copy.operations[0].id)
  expect(copy.machineActions![0].id).not.toBe('stop')
  expect(copy.partLinks![0].partId).toBe('drawing')
  expect(JSON.stringify(copy.operations[0].smartHeight)).toContain(copy.id)
  expect(state().project.beds![0].setupIds).toContain(copy.id)
  expect(state().project.workholding!.instances[0].setupScope).toEqual({ kind: 'setups', setupIds: [a.id, copy.id] })
  entries.find(c => c.id === 'same')!.run()
  expect(state().project.setups.at(-1)!.wcs.fixtureOffset).toBe(54)
  state().undo()
  expect(state().project.setups.some(s => s.id === copy.id)).toBe(true)
})
