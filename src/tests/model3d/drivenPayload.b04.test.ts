// B-04 (the owner 11-04: "All three now: B-04, then B-05, then B-06"): every size of a feature can be
// driven by a formula, through ONE resolver both replays call (doc/params/driven.ts). A payload
// with no formula is byte-identical and is never written.
import { describe, expect, it } from 'vitest'
import {
  checkDrivenExpression,
  dagParamLookup,
  drivenExpressionsPatch,
  ElementMap,
  FeatureDag,
  RegenScheduler,
  resolveDrivenPayload,
  type FeatureOp,
} from '../../doc'
import { drivenConsumes } from '../../components/model3d/dialogs/drivenConsumes'
import { EditFeaturePayloadCommand } from '../../components/model3d/dialogs/EditFeaturePayloadCommand'
import { createFeatureCommand } from '../../components/model3d/dialogs/createFeatureCommand'

function dagWith(params: Record<string, number>): FeatureDag {
  const dag = new FeatureDag()
  for (const [name, value] of Object.entries(params)) {
    dag.insertNode({ id: `param:${name}`, kind: 'parameter', payload: { name, expression: String(value), value } })
  }
  return dag
}

describe('B-04 resolveDrivenPayload', () => {
  it('drives every field the map names: fillet radius, shell thickness, hole depth', () => {
    const dag = dagWith({ r: 2, wall: 1.5, d: 8 })
    dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'fillet', radius: 1, expressions: { radius: 'r*2' } } })
    dag.insertNode({ id: 'F2', kind: 'feature', payload: { opType: 'shell', thickness: 1, expressions: { thickness: 'wall' } } })
    dag.insertNode({ id: 'F3', kind: 'feature', payload: { opType: 'hole', diameter: 5, depth: 1, expressions: { depth: 'd+2', diameter: 'd/2' } } })
    expect(resolveDrivenPayload(dag, dag.getNode('F1')!).node.payload.radius).toBe(4)
    expect(resolveDrivenPayload(dag, dag.getNode('F2')!).node.payload.thickness).toBe(1.5)
    const hole = resolveDrivenPayload(dag, dag.getNode('F3')!)
    expect([hole.node.payload.depth, hole.node.payload.diameter]).toEqual([10, 4])
    // written back, so the literal is always the last good value
    expect(dag.getNode('F3')!.payload.depth).toBe(10)
  })

  it('a payload with no formula is returned as the very same node and nothing is written', () => {
    const dag = dagWith({})
    dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'extrude', distance: 15 } })
    const node = dag.getNode('F1')!
    const before = JSON.stringify(node.payload)
    const out = resolveDrivenPayload(dag, node)
    expect(out.node).toBe(node)
    expect(out.diagnostics).toEqual([])
    expect(JSON.stringify(dag.getNode('F1')!.payload)).toBe(before)
    expect('expressions' in dag.getNode('F1')!.payload).toBe(false)
  })

  it('an unknown name keeps the last good value and reports a warning naming the field', () => {
    const dag = dagWith({})
    dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'chamfer', distance: 3, expressions: { distance: 'zz' } } })
    const out = resolveDrivenPayload(dag, dag.getNode('F1')!)
    expect(out.node.payload.distance).toBe(3)
    expect(out.diagnostics).toHaveLength(1)
    expect(out.diagnostics[0]).toMatchObject({ severity: 'warning', params: { id: 'F1', field: 'distance', paramCode: 'PARAM_UNKNOWN_REFERENCE' } })
  })

  it('replays through the scheduler: a parameter edit changes every driven size on the next pass', async () => {
    const dag = dagWith({ height: 10 })
    dag.insertNode({ id: 'param:h2', kind: 'parameter', consumes: ['param:height'], payload: { name: 'h2', expression: 'height*2', value: 20 } })
    dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['param:h2'], payload: { opType: 'extrude', distance: 1, expressions: { distance: 'h2' } } })
    const scheduler = new RegenScheduler(dag, new ElementMap())
    const seen: number[] = []
    const op: FeatureOp = async (node) => {
      if (node.kind === 'feature') seen.push(resolveDrivenPayload(dag, node).node.payload.distance as number)
      return { ok: true, diagnostics: [] }
    }
    scheduler.markDirty('F1')
    await scheduler.run(op)
    dag.setPayload('param:h2', { name: 'h2', expression: 'height*2', value: 24 })
    scheduler.markDirty('param:h2')
    await scheduler.run(op)
    expect(seen).toEqual([20, 24])
  })
})

describe('B-04 edit-time check and the saved shape', () => {
  it('a name or formula is checked against the part now; a bad one is refused, never committed', () => {
    const lookup = dagParamLookup(dagWith({ w: 5 }))
    expect(checkDrivenExpression(' w*2 ', lookup)).toEqual({ ok: true, value: 10, source: 'w*2' })
    expect(checkDrivenExpression('zz', lookup)).toMatchObject({ ok: false, diag: { code: 'PARAM_UNKNOWN_REFERENCE' } })
    expect(checkDrivenExpression('1 +', lookup)).toMatchObject({ ok: false })
  })

  it('the patch is {} with no formula (byte-identical payload) and sorted when it has some', () => {
    expect(drivenExpressionsPatch({})).toEqual({})
    expect(drivenExpressionsPatch({ distance: '  ', radius: undefined })).toEqual({})
    expect(JSON.stringify(drivenExpressionsPatch({ wallThickness: 'w', distance: 'h2' }))).toBe('{"expressions":{"distance":"h2","wallThickness":"w"}}')
  })

  it('consumes follow the formulas on create and on edit, whichever tool wrote the payload', () => {
    expect(drivenConsumes(['B1'], { radius: 2 })).toEqual(['B1'])
    expect(drivenConsumes(['B1', 'param:old'], { radius: 2 })).toEqual(['B1'])
    expect(drivenConsumes(['B1'], { radius: 2, expressions: { radius: 'r+t' } })).toEqual(['B1', 'param:r', 'param:t'])

    const dag = dagWith({ r: 2 })
    dag.insertNode({ id: 'B1', kind: 'feature', payload: { opType: 'extrude', distance: 5 } })
    createFeatureCommand(dag, { id: 'F1', kind: 'feature', consumes: ['B1'], payload: { opType: 'fillet', ownerId: 'B1', radius: 2, expressions: { radius: 'r' } } }).do(dag)
    expect(dag.getNode('F1')!.consumes).toEqual(['B1', 'param:r'])
    const edit = new EditFeaturePayloadCommand('F1', { opType: 'fillet', ownerId: 'B1', radius: 2 }, ['B1', 'param:r'])
    edit.do(dag)
    expect(dag.getNode('F1')!.consumes).toEqual(['B1'])
    edit.undo(dag)
    expect(dag.getNode('F1')!.consumes).toEqual(['B1', 'param:r'])
  })
})
