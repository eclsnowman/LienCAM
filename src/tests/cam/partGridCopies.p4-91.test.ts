import { expect, it } from 'vitest'
import type { ImportedGeometry, Project, Setup } from '../../types'
import { buildPostInput } from '../../lib/post/buildPostInput'
import { postProgram } from '../../lib/post'
import { UCCNC_CONFIG } from '../../lib/post/dialects/uccnc'
import { makeMachine, makeOp, makeStock, makeTool, makeWcs, stampGenerationCurrent } from '../post/helpers'
import { collectToolpathSections } from '../../lib/cam/nesting/nestRuntime'
import { HeightmapSimulator } from '../../lib/simulation/HeightmapSimulator'
import { checkWorkholdingContact, workholdingBoxMesh } from '../../lib/simulation/workholdingContact'
import { buildFrames } from '../../components/simulation/SimulationPanel'
import { setupEnabledCutTimeMs } from '../../lib/cam/operationSuppression'
import { estimateRuntimeMs } from '../../lib/cam/runtime'

it('posts and simulates all six grid copies from one set of operations, checking clamps per copy', () => {
  const geo = { id: 'part', format: 'dxf', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 0 }, size: { x: 20, y: 20, z: 0 }, center: { x: 10, y: 10, z: 0 } },
  } as ImportedGeometry
  const drill = makeOp({ id: 'drill', type: 'drill', params: { geometryId: geo.id, cycleType: 'dwell', dwell: 0.2 }, toolpathMoves: [
    { type: 'rapid', x: 10, y: 10, z: 10, role: 'rapid' },
    { type: 'feed', x: 10, y: 10, z: -2, role: 'plunge', feed: 100, dwellMs: 200 },
    { type: 'rapid', x: 10, y: 10, z: 10, role: 'rapid' },
  ] })
  const contour = makeOp({ id: 'contour', toolId: 't2', params: { geometryId: geo.id }, toolpathMoves: [
    { type: 'rapid', x: 5, y: 5, z: 10, role: 'rapid' },
    { type: 'feed', x: 5, y: 5, z: -2, role: 'plunge', feed: 100 },
    { type: 'arc_ccw', x: 15, y: 5, cx: 10, cy: 5, z: -2, role: 'cut', feed: 500 },
    { type: 'rapid', x: 15, y: 5, z: 10, role: 'rapid' },
  ] })
  const setup: Setup = { id: 'setup', name: 'Grid', wcs: makeWcs(), stock: makeStock(), notes: '', operations: [drill, contour],
    partLinks: [{ id: 'link', partId: geo.id, partKind: 'geometry', pose: { position: geo.position, rotation: geo.rotation }, turn: 'none',
      pattern: { rows: 2, columns: 3, pitchXMm: 40, pitchYMm: 40 } }],
  }
  const project = { id: 'grid', geometry: [geo], setups: [setup], activeSetupId: setup.id, machine: makeMachine(),
    toolLibrary: [makeTool(), makeTool({ id: 't2', toolNumber: 2 })], stocks: [], nests: [],
  } as unknown as Project
  for (const op of setup.operations) stampGenerationCurrent(project, setup, op, project.toolLibrary.find(t => t.id === op.toolId)!)
  const seeds = JSON.stringify(setup.operations)
  const input = buildPostInput(project, setup)
  const sections = input.setup.operations
  expect(sections.map(s => s.op.id)).toEqual(['drill', 'contour'])
  expect(sections[0].moves.filter(m => m.role === 'plunge')).toHaveLength(6)
  expect(sections[1].moves.filter(m => m.type === 'arc_ccw')).toHaveLength(6)
  expect(sections[0].moves.filter(m => m.dwellMs === 200)).toHaveLength(6)
  const posted = postProgram(input, UCCNC_CONFIG)
  expect(posted.diagnostics.filter(d => d.level === 'error')).toEqual([])
  // The initial tool is preloaded; only the change to the contour tool is needed.
  expect(posted.gcode.match(/M6/g)).toHaveLength(1)
  expect(posted.gcode.match(/G4 /g)).toHaveLength(6)
  expect(posted.gcode).toContain('X90')
  expect(posted.gcode).toContain('Y50')
  // The production simulation collector and frame builder must see the exact posted stream.
  const sim = collectToolpathSections(setup.operations, project.geometry, project.nests, { project, setup })
  expect(sim.map(s => s.moves)).toEqual(sections.map(s => s.moves))
  const sourceMs = setup.operations.reduce((sum, op) => sum + estimateRuntimeMs(op.toolpathMoves!, 5000), 0)
  const gridMs = setupEnabledCutTimeMs(setup.operations, { partGrid: { project, setup }, rapidRate: 5000 })
  expect(gridMs).toBeGreaterThanOrEqual(6 * sourceMs)
  expect(gridMs).toBeLessThan(7 * sourceMs)
  const field = new HeightmapSimulator(0, 0, 120, 80, 0, -4, 0.5)
  for (const sec of sim) {
    const frames = buildFrames(sec.moves, 5000).frames
    for (const f of frames) field.sweepMoveWithProfile(f.fromX, f.fromY, f.fromZ, f.toX, f.toY, f.toZ, 3, () => 0)
  }
  for (const x of [10, 50, 90]) for (const y of [10, 50]) {
    const at = Math.floor(y / field.cellSize) * field.nx + Math.floor(x / field.cellSize)
    expect(field.heights[at], `stock removed at copy ${x},${y}`).toBe(-2)
    const clamp = workholdingBoxMesh({ ...geo.boundingBox, min: { x: -1, y: -1, z: -3 }, max: { x: 1, y: 1, z: 0 } },
      { x, y, z: 0 }, geo.rotation)
    const report = checkWorkholdingContact({ moves: sim[0].moves, tool: project.toolLibrary[0], workholding: [clamp], allowanceMm: 0.25 })
    expect(report.hits.length, `clamp contact checked at copy ${x},${y}`).toBeGreaterThan(0)
  }
  expect(JSON.stringify(setup.operations)).toBe(seeds)
})
