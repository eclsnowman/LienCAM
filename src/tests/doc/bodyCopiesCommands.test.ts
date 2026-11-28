import { describe, expect, it, vi } from 'vitest'
import { FeatureDag, CommandHistory, RemoveNodeCommand, CompositeCommand, SetSuppressedCommand } from '../../doc'
import { bodyCopiesCommand, bodyCopiesRemovedIds, bodyCopyDelta, parseBodyCopiesPayload, replayBodyCopiesGroup, takePreparedBodyCopy } from '../../doc/features/bodyCopies'
import { planFeatureDelete } from '../../components/model3d/tree/featureDelete'
import { bodyFeatureIds, liveBodyFeatureIds } from '../../components/model3d/bodyLineage'
import { CURRENT_SCHEMA_VERSION, migrateToCurrent } from '../../doc/persist/versioning'
import type { BodyHandle } from '../../geom/geom-service'

const raw = (overrides = {}) => ({ opType: 'bodyCopies', version: 1, sourceBodyId: 'B', direction: { kind: 'vector', value: { x: 2, y: 0, z: 0 } }, spacingMm: 15, count: 4, suppressedSlots: [], name: 'Row', ...overrides })
function fixture() {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'B', kind: 'import', payload: {} })
  const history = new CommandHistory(dag)
  return { dag, history }
}
describe('WO-3246 independent row commands', () => {
  it.each([{ count: 1 }, { count: 2.5 }, { spacingMm: 0 }, { spacingMm: Infinity }, { direction: { kind: 'vector', value: { x: 0, y: 0, z: 0 } } }, { suppressedSlots: [0] }, { suppressedSlots: [1, 1] }])('rejects an invalid distribution %j atomically', invalid => {
    const { dag, history } = fixture()
    expect(() => history.execute(bodyCopiesCommand(dag, 'G', raw(invalid)))).toThrow()
    expect(dag.nodeIds()).toEqual(['B'])
  })
  it('normalizes direction and retains slot numbers without a count ceiling', () => {
    const p = parseBodyCopiesPayload(raw({ count: 10001, suppressedSlots: [2, 10002] }))!
    expect(p.count).toBe(10001)
    expect(p.direction.value).toEqual({ x: 1, y: 0, z: 0 })
    expect(bodyCopyDelta(p, 3)).toEqual({ x: 45, y: 0, z: 0 })
    expect(parseBodyCopiesPayload(raw({ direction: { kind: 'vector', value: { x: -3, y: 0, z: 0 } } }))!.direction.value.x).toBe(-1)
  })
  it('creates one history step, keeps the source live, and excludes the group from bodies', () => {
    const { dag, history } = fixture()
    history.execute(bodyCopiesCommand(dag, 'G', raw()))
    expect(dag.getNode('G-member-3')!.payload.transform).toEqual({ kind: 'linearMember', groupId: 'G', slot: 3 })
    expect(bodyFeatureIds(dag)).toEqual(['B', 'G-member-1', 'G-member-2', 'G-member-3'])
    expect(liveBodyFeatureIds(dag, () => true)).toEqual(bodyFeatureIds(dag))
    history.undo()
    expect(dag.nodeIds()).toEqual(['B'])
    history.redo()
    expect(dag.has('G-member-3')).toBe(true)
  })
  it('suppresses a slot with the group payload in one undoable command; group suppression cascades', () => {
    const { dag, history } = fixture()
    history.execute(bodyCopiesCommand(dag, 'G', raw()))
    history.execute(bodyCopiesCommand(dag, 'G', raw({ suppressedSlots: [2] })))
    expect(bodyFeatureIds(dag)).toEqual(['B', 'G-member-1', 'G-member-3'])
    history.undo()
    expect(dag.isEffectivelySuppressed('G-member-2')).toBe(false)
    history.execute(new SetSuppressedCommand('G', true))
    expect(bodyFeatureIds(dag)).toEqual(['B'])
  })
  it('shrinks highest slots with their dependent closure, undo restores it, and regrowth reuses IDs', () => {
    const { dag, history } = fixture()
    history.execute(bodyCopiesCommand(dag, 'G', raw()))
    dag.insertNode({ id: 'H', kind: 'feature', consumes: ['G-member-3'], payload: { opType: 'hole', ownerId: 'G-member-3' } })
    expect(bodyCopiesRemovedIds(dag, 'G', 2)).toEqual(['H', 'G-member-3', 'G-member-2'])
    history.execute(bodyCopiesCommand(dag, 'G', raw({ count: 2 })))
    expect(dag.has('H')).toBe(false)
    history.undo()
    expect(dag.getNode('H')!.consumes).toEqual(['G-member-3'])
    history.redo()
    history.execute(bodyCopiesCommand(dag, 'G', raw()))
    expect(dag.has('G-member-3')).toBe(true)
    expect(dag.has('H')).toBe(false)
    expect(dag.getNode('G')!.payload.memberGenerations).toEqual({ 2: 1, 3: 1 })
  })
  it('deleting group removes members and dependents; deleting source includes the group', () => {
    const { dag, history } = fixture()
    history.execute(bodyCopiesCommand(dag, 'G', raw()))
    for (const id of ['G', 'B']) {
      const plan = planFeatureDelete(dag, id)
      expect(plan.ok).toBe(true)
      if (!plan.ok) return
      expect(plan.idsToRemove.has('G-member-3')).toBe(true)
      history.execute(new CompositeCommand(plan.removalOrder.map(n => new RemoveNodeCommand(n))))
      expect(dag.has('G')).toBe(false)
      history.undo()
    }
  })
  it('refuses cycles and member identity collisions without changing the existing group', () => {
    const { dag, history } = fixture()
    history.execute(bodyCopiesCommand(dag, 'G', raw()))
    expect(() => bodyCopiesCommand(dag, 'G', raw({ sourceBodyId: 'G-member-1' }))).toThrow()
    expect(dag.getNode('G')!.consumes).toEqual(['B'])
    dag.insertNode({ id: 'G-member-4', kind: 'feature', payload: { opType: 'extrude' } })
    expect(() => bodyCopiesCommand(dag, 'G', raw({ count: 5 }))).toThrow()
    expect(dag.getNode('G')!.payload.count).toBe(4)
  })
  it('stages all members and releases every temporary body on a later resource failure', async () => {
    const { dag, history } = fixture()
    history.execute(bodyCopiesCommand(dag, 'G', raw()))
    const dispose = vi.fn(async () => {})
    const transformBody = vi.fn().mockResolvedValueOnce({ ok: true, body: 101 as BodyHandle, diagnostics: [] }).mockRejectedValueOnce(new Error('allocation failed'))
    const result = await replayBodyCopiesGroup(dag, dag.getNode('G')!, { client: { transformBody, dispose }, lookupLiveBody: () => 100 as BodyHandle, refusalText: () => 'Cannot copy' })
    expect(result.ok).toBe(false)
    expect(dispose).toHaveBeenCalledWith(101)
    expect(takePreparedBodyCopy(dag, 'G', 'G-member-1')).toBeUndefined()
  })
  it('advances the archive stamp without rewriting legacy payloads', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(12)
    const result = migrateToCurrent({ schemaVersion: 11 }, { sentinel: 'unchanged' })
    expect(result.manifest.schemaVersion).toBe(12)
    expect(result.document).toEqual({ sentinel: 'unchanged' })
  })
})
