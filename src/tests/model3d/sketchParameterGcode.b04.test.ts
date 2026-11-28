// B-04 slice 2, Architect (#489): "prove NEMA17 G-code is byte-identical when no sizes are named."
//
// Slice 2 adds one thing to a replay: the sketch node's parameter check before the profile read. With
// no named size it must not touch the solver or the sketch. This runs the NEMA17 plate sketch through
// that step, then through the production chain the plate takes to the machine (bake -> Contour
// toolpaths, the outer square outside and the five holes inside -> GRBL post), and compares the
// program with the same chain on the sketch as authored (what every replay before slice 2 read).
// The solver handed to the step throws on any use, so "never enters the solver" is proven too.
import { createHash } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import type { GcsWrapper } from '@salusoft89/planegcs'
import { resolveSketchNodeParameters } from '../../components/model3d/workbench/sketchParameters'
import { bakeSketch } from '../../lib/sketch/bake'
import type { Sketch } from '../../lib/sketch/types'
import { buildContourToolpath } from '../../lib/cam/contour2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { ContourWorkerPayload } from '../../lib/cam/types'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { emitProgram } from '../../lib/post/emit'
import { GRBL_CONFIG } from '../../lib/post/dialects/grbl'
import { resolveCoolant, resolveSpindle } from '../../lib/post/resolve'
import type { PostOperation } from '../../lib/post/types'
import type { Loop2D } from '../../types'
import { makeMachine, makeOp, makeTool, makeWcs } from '../post/helpers'
import { ID, XY, nema17Plate, partWith } from './nema17Plate.fixture'

const machine = makeMachine({ coolant: false })
const tool = makeTool({ id: 't1', toolNumber: 1, diameter: 2 })

function contour(id: string, loops: Loop2D[], side: 'outer' | 'inner'): PostOperation {
  const payload = {
    opId: id, setupId: 's', loops, wcsOrigin: { x: 0, y: 0, z: 0 },
    params: { geometryId: 'g', loopIds: [], side, direction: 'climb', tabs: false },
    tool,
    heights: { clearanceHeight: 5, retractHeight: 3, feedHeight: 1, topHeight: 0, topHeightMode: 'absolute', bottomHeight: -3, bottomHeightMode: 'absolute' },
    passes: { stepdown: 1.5, stepover: 0.5, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0, },
  } as unknown as ContourWorkerPayload
  const moves = buildContourToolpath(payload)
  const op = makeOp({ id, name: id, toolId: tool.id, toolpathMoves: moves })
  return { op, tool, feeds: resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate), spindle: resolveSpindle(op, tool, machine), coolant: resolveCoolant(tool, machine), moves }
}

/** The plate's program: the square cut outside, then the holes and the bore cut inside. */
function program(sketch: Sketch): string {
  const loops = bakeSketch(sketch).loops.filter(l => l.closed)
  const square = loops.reduce((a, b) => (b.area > a.area ? b : a))
  const ops = [contour('outside', [square], 'outer'), contour('holes', loops.filter(l => l !== square), 'inner')]
  return emitProgram({ machine, setup: { wcs: makeWcs(), operations: ops } }, GRBL_CONFIG).lines.join('\n')
}

/** A solver that fails the test if the step reaches for it. */
const untouchable = new Proxy({}, { get: (_t, key) => { throw new Error(`the solver was used (${String(key)})`) } }) as GcsWrapper

beforeAll(async () => { await ensureClipperReady() })

describe('B-04 slice 2: no named size, the same G-code', () => {
  it('the NEMA17 plate program is byte-identical after the slice 2 sketch step', async () => {
    const authored = nema17Plate(undefined)
    const dag = await partWith(authored)
    const before = JSON.stringify(dag.getNode(ID)!.payload)
    const step = resolveSketchNodeParameters(dag, ID, XY, untouchable)
    expect(step).toMatchObject({ ok: true, changed: false })
    expect(JSON.stringify(dag.getNode(ID)!.payload), 'the sketch is not rewritten').toBe(before)

    const was = program(authored)
    const now = program(dag.getNode(ID)!.payload.sketch as Sketch)
    const sha = (text: string) => createHash('sha256').update(text).digest('hex')
    console.log(`B-04 slice 2 G-code identity, NEMA17 plate: ${was.split('\n').length} lines, sha256 ${sha(was)} before, ${sha(now)} after`)
    expect(was.split('\n').filter(l => /^G1 /.test(l)).length, 'a real program, with cuts').toBeGreaterThan(10)
    expect(now).toBe(was)
    // the oracle can fail: the same chain on a 24 mm bore is another program
    const wider = { ...authored, entities: authored.entities.map(e => (e.id === 'bore' && e.kind === 'circle' ? { ...e, radius: 12 } : e)) }
    expect(program(wider)).not.toBe(was)
  })
})
