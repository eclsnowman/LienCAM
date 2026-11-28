// Owner 2026-11-24: rulings 7153615810 / 7154950225 preserve interior
// Pocket endings and Open Contour. Baselines are production Generate on main.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Project, ToolpathMove } from '../../types'
import type { PocketWorkerPayload, WorkerRequestMsg } from '../../lib/cam/types'
import type { PostInput } from '../../lib/post/types'
import { postProgram, LINUXCNC_CONFIG } from '../../lib/post'
import { checkChamferEngagementSweep, createClearSpaceStockEnvelope, buildClearSpaceSolidColumns, checkClearSpaceCandidateSweep } from '../../lib/cam/holderClearance'
import { prepareProfileClearSpace } from '../../lib/cam/holderClearanceGate'
import { operationRegenerationInputsKey } from '../../lib/cam/generationFingerprint'

interface Fixture {
  request: WorkerRequestMsg
  moves: ToolpathMove[]
  postInput: PostInput
  gcode: string
}
function read(name: string): Fixture {
  return JSON.parse(readFileSync(`src/tests/fixtures/P5-6/${name}-main.json`, 'utf8'))
}
type Reply = { type: string; moves?: ToolpathMove[]; error?: string; message?: string }
let run: (request: WorkerRequestMsg) => Promise<Reply>
beforeAll(async () => {
  let deliver: (reply: Reply) => void
  const scope = {
    onmessage: null as null | ((event: { data: WorkerRequestMsg }) => unknown),
    postMessage(reply: Reply) {
      if (reply.type === 'TOOLPATH_COMPLETE' || reply.type === 'TOOLPATH_ERROR') deliver(reply)
    },
  }
  vi.stubGlobal('self', scope)
  await import('../../lib/cam/toolpathWorker')
  run = request => new Promise(resolve => {
    deliver = resolve
    void scope.onmessage!({ data: request })
  })
})
afterAll(() => vi.unstubAllGlobals())

function expectUnchanged(fixture: Fixture, reply: Reply) {
  expect(reply.type, reply.error ?? reply.message).toBe('TOOLPATH_COMPLETE')
  expect(JSON.stringify(reply.moves)).toBe(JSON.stringify(fixture.moves))
  fixture.postInput.setup.operations[0].moves = reply.moves!
  const posted = postProgram(fixture.postInput, LINUXCNC_CONFIG)
  expect(posted.ok, JSON.stringify(posted.diagnostics)).toBe(true)
  expect(posted.gcode).toBe(fixture.gcode)
}

it('Open Contour keeps main moves and normal posted bytes after final worker proof', async () => {
  const fixture = read('open-contour')
  expectUnchanged(fixture, await run(fixture.request))
}, 60_000)

it('Pocket ending in cleared interior without a final wall lap keeps main moves and posted bytes', async () => {
  const fixture = read('outside-plunge')
  expectUnchanged(fixture, await run(fixture.request))
}, 60_000)

it('Pocket AUTO certifies its final quarter at a wall endpoint near a corner and passes worker reproof', async () => {
  const fixture = read('inside-plunge')
  const reply = await run(fixture.request)
  expect(reply.type, reply.error ?? reply.message).toBe('TOOLPATH_COMPLETE')
  const moves = reply.moves!, departure = moves.at(-3)!, from = moves.at(-4)!
  expect(moves.slice(0, -3)).toEqual(fixture.moves.slice(0, -2))
  expect(['arc_cw', 'arc_ccw']).toContain(departure.type)
  expect(departure.z).toBe(from.z)
  const radius = Math.hypot(from.x - departure.cx!, from.y - departure.cy!)
  expect(radius).toBeGreaterThan(0)
  // T1/LK6 permit a bounded cutting departure. A newly certified larger
  // radius is valid; the authorizing size contract is the final D/4 cap.
  expect(radius).toBeLessThanOrEqual((fixture.request.payload as PocketWorkerPayload).tool.diameter / 4 + 1e-9)
  expect(Math.hypot(departure.x - departure.cx!, departure.y - departure.cy!)).toBeCloseTo(radius, 8)
  expect(Math.hypot(departure.x - from.x, departure.y - from.y)).toBeCloseTo(radius * Math.SQRT2, 8)
  expect(moves.slice(-2).map(m => m.z)).toEqual(fixture.moves.slice(-2).map(m => m.z))
  expect(moves.slice(-2).every(m => m.x === departure.x && m.y === departure.y)).toBe(true)
}, 60_000)

it('a complete arc enclosure moving away from stock credits the actual starting cut pose', () => {
  const { payload } = JSON.parse(readFileSync('src/tests/fixtures/P5-6/pocket-request.json', 'utf8')) as { payload: PocketWorkerPayload }
  const tool = { ...payload.tool, diameter: 2, shankDiameter: 2, fluteLength: 2, overallLength: 5,
    holderId: undefined, lengthBelowHolder: undefined }
  const from = { x: 0, y: 0, z: 0 }, to = { x: -.2, y: .2, z: 0 }, start = { x: 0, y: -1, z: 0 }
  const stock = createClearSpaceStockEnvelope({ minX: .85, maxX: 1.05, minY: -.201, maxY: -.001, minZ: 0, maxZ: 1 }, .2, 1,
    [{ tool, cutter: { kind: 'flat', diameter: 2 }, liftMm: 0, moves: [
      { type: 'rapid', ...start }, { type: 'feed', role: 'cut', ...from, feed: 100 },
    ] }])
  // This triangle encloses the whole R.2 quarter at (0,0), centre (-.2,0).
  // Every stock-cell point is closest to the already-executed starting pose.
  expect(checkChamferEngagementSweep({ from, to, xyHull: [from, { x: 0, y: .2 }, to], stock, tool,
    evidence: { stock: 'retained-envelope', frame: 'world', workholding: 'complete' } },
  { path: [start, from, start], z: 0, leadChord: true, actualSegments: [{ from: start, to: from }] }).status).toBe('clear')
})
it('partial stock cells credit only conservative subsets of executed true cutting arcs', () => {
  const { payload } = JSON.parse(readFileSync('src/tests/fixtures/P5-6/pocket-request.json', 'utf8')) as { payload: PocketWorkerPayload }
  const tool = { ...payload.tool, diameter: 2, shankDiameter: 2, fluteLength: 2, overallLength: 5,
    holderId: undefined, lengthBelowHolder: undefined }
  const a = { x: .05, y: 0, z: 0 }, start = { x: -.1, y: 0, z: 0 }
  const from = { x: 0, y: 0, z: 0 }, to = { x: -.2, y: .2, z: 0 }
  const result = (retainArc: boolean) => {
    const stock = createClearSpaceStockEnvelope({ minX: .9, maxX: 1.1, minY: .1, maxY: .3, minZ: 0, maxZ: 1 }, .2, 1,
      [{ tool, cutter: { kind: 'flat', diameter: 2 }, liftMm: 0, moves: [
        { type: 'rapid', ...a }, { type: 'arc_ccw', ...a, cx: -2, cy: 0, role: 'cut', feed: 100 },
        { type: 'rapid', ...start }, { type: 'feed', ...from, role: 'cut', feed: 100 },
      ] }], retainArc)
    return checkChamferEngagementSweep({ from, to, xyHull: [from, { x: 0, y: .2 }, to], stock, tool,
      evidence: { stock: 'retained-envelope', frame: 'world', workholding: 'complete' } },
    { path: [start, from, start], z: 0, leadChord: true, actualSegments: [{ from: start, to: from }] }).status
  }
  // The short terminal line alone cannot clear the candidate. Removing only
  // the true-arc certificate contribution recovers the intended refusal.
  expect(result(false)).toBe('collision')
  expect(result(true)).toBe('clear')
})
it('final cutting engagement spends only its budget and never permits fixture contact', () => {
  const { payload } = JSON.parse(readFileSync('src/tests/fixtures/P5-6/pocket-request.json', 'utf8')) as { payload: PocketWorkerPayload }
  const tool = { ...payload.tool, diameter: 2, shankDiameter: 2, fluteLength: 2, overallLength: 5,
    holderId: undefined, lengthBelowHolder: undefined }
  const a = { x: -1, y: 0, z: 0 }, b = { x: 1, y: 0, z: 0 }
  const from = { x: 0, y: 0, z: 0 }, to = { x: .01, y: -.002, z: 0 }
  const stock = createClearSpaceStockEnvelope({ minX: 0, maxX: .05, minY: -1.05, maxY: -1, minZ: 0, maxZ: 1 }, .05, 1,
    [{ tool, cutter: { kind: 'flat', diameter: 2 }, liftMm: 0, moves: [
      { type: 'rapid', ...a }, { type: 'feed', role: 'cut', ...b, feed: 100 },
    ] }])
  const fixture = buildClearSpaceSolidColumns({
    positions: new Float32Array([0,-1.05,0,.05,-1.05,0,.05,-1,0,0,-1,0,0,-1.05,1,.05,-1.05,1,.05,-1,1,0,-1,1]),
    indices: new Uint32Array([0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]),
  })
  expect(fixture).not.toBeNull()
  const check = (budget: number, withFixture = false) => checkChamferEngagementSweep({
    from, to, xyHull: [from, { x: .01, y: 0 }, to], stock, tool,
    ...(withFixture ? { workholding: [fixture!] } : {}),
    evidence: { stock: 'retained-envelope', frame: 'world', workholding: 'complete' },
  }, { path: [a, b], z: 0, leadChord: true, actualSegments: [{ from: a, to: b }],
    departureToleranceMm: budget, departureAnchor: from })
  expect(check(.001).status).toBe('collision')
  expect(check(.005).status).toBe('clear')
  expect(check(.005, true)).toMatchObject({ status: 'collision', blocker: { component: 'cutter', obstacle: 'workholding' } })
  // The now-certified cut endpoint is a known executed pose. Withdrawal gets
  // no tolerance budget: only its existing volume, with the full assembly.
  const withdraw = (withFixture = false) => checkChamferEngagementSweep({
    from: to, to: { ...to, z: 1 }, supportPlaneZ: to.z, stock, tool,
    ...(withFixture ? { workholding: [fixture!] } : {}),
    evidence: { stock: 'retained-envelope', frame: 'world', workholding: 'complete' },
  }, { path: [to, to], z: to.z, leadChord: true, actualSegments: [{ from: to, to }] })
  expect(withdraw().status).toBe('clear')
  expect(withdraw(true)).toMatchObject({ status: 'collision', blocker: { component: 'cutter', obstacle: 'workholding' } })
})

it('certificate-only islands remain independent parts and never declassify actual fixtures', () => {
  const { payload } = JSON.parse(readFileSync('src/tests/fixtures/P5-6/pocket-request.json', 'utf8')) as { payload: PocketWorkerPayload }
  const tool = { ...payload.tool, diameter: 2, shankDiameter: 2, fluteLength: 2, overallLength: 5,
    holderId: undefined, lengthBelowHolder: undefined }
  const mesh = {
    positions: new Float32Array([-1,-1,0,1,-1,0,1,1,0,-1,1,0,-1,-1,1,1,-1,1,1,1,1,-1,1,1]),
    indices: new Uint32Array([0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]),
  }
  const input = { ...payload, tool, stockBlock: { min: { x: -1, y: -1, z: 0 }, max: { x: 1, y: 1, z: 1 } },
    remainingStock: undefined, entryPart: undefined, clearancePart: undefined, workholding: [],
    entryKeepOuts: [mesh], entryProtectedIslands: [[{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }]],
    entryEvidence: { frame: 'world' as const, stockSource: 'loaded-stock-envelope' as const,
      dispatch: { opId: payload.opId, setupId: payload.setupId }, workholding: { complete: true, omissions: [] } },
  }
  const part = prepareProfileClearSpace(input, true)
  expect(part.input, part.reason).toBeDefined()
  expect(part.input!.part).toBeDefined()
  expect(part.input!.workholding).toHaveLength(0)
  const from = { x: 0, y: 0, z: .5 }, to = { x: .1, y: 0, z: .5 }
  expect(checkClearSpaceCandidateSweep({ ...part.input!, from, to })).toMatchObject({ status: 'collision', blocker: { obstacle: 'part' } })
  const selected = prepareProfileClearSpace({ ...input, entryKeepOuts: [], entryParts: [mesh] }, true)
  expect(selected.input, selected.reason).toBeDefined()
  expect(checkClearSpaceCandidateSweep({ ...selected.input!, from, to })).toMatchObject({ status: 'collision', blocker: { obstacle: 'part' } })
  const fixture = prepareProfileClearSpace({ ...input, workholding: [mesh] }, true)
  expect(fixture.input, fixture.reason).toBeDefined()
  expect(checkClearSpaceCandidateSweep({ ...fixture.input!, from, to })).toMatchObject({ status: 'collision', blocker: { obstacle: 'workholding' } })
  // A complete footprint is required: one vertex outside retains strict status.
  const escaping = { ...mesh, positions: mesh.positions.slice() }
  escaping.positions[0] = -1.01
  const keepOut = prepareProfileClearSpace({ ...input, entryKeepOuts: [escaping] }, true)
  expect(keepOut.input, keepOut.reason).toBeDefined()
  expect(keepOut.input!.part).toBeUndefined()
  expect(keepOut.input!.workholding).toHaveLength(1)
})

it('independent part unions refuse local indices that would borrow another body', () => {
  const { payload } = JSON.parse(readFileSync('src/tests/fixtures/P5-6/pocket-request.json', 'utf8')) as { payload: PocketWorkerPayload }
  const positions = new Float32Array([-1,-1,0,1,-1,0,1,1,0,-1,1,0,-1,-1,1,1,-1,1,1,1,1,-1,1,1])
  const indices = new Uint32Array([0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7])
  const prepared = prepareProfileClearSpace({ ...payload,
    entryPart: { positions, indices: indices.map(i => i + 8) }, clearancePart: { positions, indices },
  }, true)
  expect(prepared.input).toBeUndefined()
  expect(prepared.reason).toContain('independent part mesh')
})

it('Pocket currency includes every physical configured row consumed by its certificate', () => {
  const project = JSON.parse(readFileSync('src/tests/fixtures/link-holes/boss.camproject', 'utf8')) as Project
  const setup = project.setups[0], operation = setup.operations.find(op => op.type === 'pocket_2d')!
  const physical = { ...project.geometry.find(g => g.id === 'obstacle')!, id: 'other-configuration', configurationId: 'other' }
  const before = { ...project, geometry: [...project.geometry, physical] }
  const after = { ...before, geometry: before.geometry.map(g => g.id === physical.id ? { ...g, position: { ...g.position, x: g.position.x + 1 } } : g) }
  const key = (p: Project) => {
    // Another family must not warm a narrower geometry-cache scope for Pocket.
    operationRegenerationInputsKey(p, setup, { ...operation, type: 'contour_2d' })
    return operationRegenerationInputsKey(p, setup, operation)
  }
  expect(key(after)).not.toBe(key(before))
})
