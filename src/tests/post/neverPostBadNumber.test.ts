import { expect, it } from 'vitest'
import { BUILT_IN_DIALECTS, postProgram, postCombined } from '../../lib/post'
import { word } from '../../lib/post/format'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import type { PostConfig, PostInput, PostOperation } from '../../lib/post/types'
import { makeMachine, makeOp, makeTool, makeWcs, move } from './helpers'

it('refuses non-finite posted numbers in every dialect without returning output', () => {
  const cases: Array<[string, (p: PostOperation, n: number, c: PostConfig) => void]> = [
    ...(['x', 'y', 'z'] as const).map(axis => [axis.toUpperCase(),
      (p: PostOperation, n: number) => { p.moves[1][axis] = n }] as [string, (p: PostOperation, n: number, c: PostConfig) => void]),
    ['I', (p, n) => { p.moves[1] = move({ type: 'arc_cw', x: 1, y: 1, cx: n, cy: 1 }) }],
    ['J', (p, n) => { p.moves[1] = move({ type: 'arc_cw', x: 1, y: 1, cx: 0, cy: n }) }],
    ['K center', (p, n) => { p.moves[1] = move({ type: 'arc_cw', arcPlane: 'xz', x: 1, z: 1, cx: 0, cz: n }) }],
    ['vendor I', (p, n, c) => {
      p.moves[1] = move({ type: 'arc_cw', x: 1, y: 1, cx: n, cy: 1 })
      c.options = { ...c.options, vendorPost: true }
      c.capabilities = { ...c.capabilities, arcs: true, arcCenterMode: 'r' }
    }],
    ['F', (p, n) => { p.moves[1].feed = n }],
    ['S', (p, n) => { p.spindle.rpm = n }],
    ['P', (p, n) => { p.moves[1].dwellMs = n }],
    ['Q', (p, n) => { p.op.type = 'drill'; p.op.params = { cycleType: 'peck', peckDepth: n } }],
    ['K', (_p, n, c) => { c.framing = { ...c.framing, programStart: [...c.framing.programStart, `G1 K${n}`] } }],
    ['R', (p, n) => { p.op.type = 'drill'; p.moves[1].z = n; p.moves[1].role = 'rapid' }],
  ]
  for (const config of BUILT_IN_DIALECTS) for (const n of [NaN, Infinity, -Infinity]) {
    for (const [address, corrupt] of cases) {
      const tool = makeTool()
      const op = makeOp({ name: 'Safety pocket', toolpathMoves: [] })
      const posted: PostOperation = { op, tool,
        feeds: resolveFeedrates(tool, undefined, 5000),
        spindle: { rpm: 12000, dir: 'cw' }, coolant: 'none',
        moves: [move({ type: 'rapid', z: 10 }), move({ x: 10, feed: 200 })] }
      const dialect = { ...config }
      corrupt(posted, n, dialect)
      const input: PostInput = { machine: makeMachine(), setup: { wcs: makeWcs(), operations: [posted] } }
      for (const result of [postProgram(input, dialect), postCombined([input], dialect, { pauseBetweenSetups: false })]) {
        const label = `${config.id} ${address} ${n}`
        expect(result.ok, label).toBe(false)
        expect(result.gcode, label).toBe('')
        expect(result.diagnostics, label).toContainEqual(expect.objectContaining({
          level: 'error', code: 'POST_NON_FINITE_NUMBER', opId: op.id,
          message: expect.stringMatching(/Safety pocket.*(move 2|operation start|drill cycle|output line [0-9]+).*finite number/),
        }))
      }
    }
    // Every address passes through the same numeric boundary.
    for (const address of ['X', 'Y', 'Z', 'I', 'J', 'K', 'R', 'F', 'S', 'P', 'Q']) {
      expect(() => word(address, n, 3), `${config.id} ${address} ${n}`).toThrow()
    }
  }
})
