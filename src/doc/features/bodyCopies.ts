// WO-3246: one non-body group and stable, independent transform children.
// The group owns every editable distribution value; members store only a slot.
import { CompositeCommand, InsertNodeCommand, InsertAtMarkerCommand, RemoveNodeCommand, SetConsumesCommand, SetSuppressedCommand, type Command } from '../commands'
import type { DagNodeSnapshot, FeatureDag } from '../dag'
import type { BodyHandle, OpResult, Vec3, TransformBodyRequest } from '../../geom/geom-service'

export interface BodyCopiesPayloadV1 {
  opType: 'bodyCopies'
  version: 1
  sourceBodyId: string
  direction: { kind: 'vector'; value: Vec3 }
  spacingMm: number
  count: number
  suppressedSlots: number[]
  name: string
  // Tombstones survive count shrink: recreating a body must not resurrect old CAM face references.
  memberGenerations?: Record<string, number>
}
export const bodyCopyMemberId = (groupId: string, slot: number): string => `${groupId}-member-${slot}`

export function parseBodyCopiesPayload(p: Record<string, unknown>): BodyCopiesPayloadV1 | undefined {
  if (p.opType !== 'bodyCopies' || p.version !== 1 || typeof p.sourceBodyId !== 'string' || !p.sourceBodyId || typeof p.name !== 'string') return undefined
  if (!Number.isSafeInteger(p.count) || (p.count as number) < 2 || typeof p.spacingMm !== 'number' || !Number.isFinite(p.spacingMm) || p.spacingMm <= 0) return undefined
  const d = p.direction as BodyCopiesPayloadV1['direction'] | undefined
  if (d?.kind !== 'vector' || !d.value || ![d.value.x, d.value.y, d.value.z].every(v => typeof v === 'number' && Number.isFinite(v))) return undefined
  const length = Math.hypot(d.value.x, d.value.y, d.value.z)
  if (!(length > 0) || !Number.isFinite(length)) return undefined
  if (!Array.isArray(p.suppressedSlots) || p.suppressedSlots.some(s => !Number.isSafeInteger(s) || s < 1) || new Set(p.suppressedSlots).size !== p.suppressedSlots.length) return undefined
  if (p.memberGenerations !== undefined && (p.memberGenerations === null || typeof p.memberGenerations !== 'object' || Array.isArray(p.memberGenerations) || Object.entries(p.memberGenerations).some(([slot, generation]) => !/^[1-9][0-9]*$/.test(slot) || !Number.isSafeInteger(Number(slot)) || !Number.isSafeInteger(generation) || (generation as number) < 0))) return undefined
  // Retain out-of-range suppression so shrinking and regrowing never renumbers slots.
  return { ...p, direction: { kind: 'vector', value: { x: d.value.x / length, y: d.value.y / length, z: d.value.z / length } }, suppressedSlots: [...p.suppressedSlots].sort((a, b) => a - b) } as BodyCopiesPayloadV1
}

export function bodyCopyMemberInput(groupId: string, p: BodyCopiesPayloadV1, slot: number) {
  return { id: bodyCopyMemberId(groupId, slot), kind: 'feature' as const, consumes: [groupId, p.sourceBodyId],
    suppressed: p.suppressedSlots.includes(slot),
    payload: { opType: 'bodyTransform', version: 1, sourceBodyId: p.sourceBodyId, result: 'copy', transform: { kind: 'linearMember', groupId, slot }, name: `${p.name} ${slot + 1}` } }
}

/** The existing delete confirmation displays this exact closure before Apply. */
export function bodyCopiesRemovedIds(dag: FeatureDag, groupId: string, count: number): string[] {
  const prior = parseBodyCopiesPayload(dag.getNode(groupId)?.payload ?? {})
  const removed = new Set<string>()
  for (let slot = count; slot < (prior?.count ?? count); slot++) {
    const id = bodyCopyMemberId(groupId, slot)
    if (dag.has(id)) {
      removed.add(id)
      for (const dependent of dag.transitiveConsumersOf(id)) removed.add(dependent)
    }
  }
  return dag.featureOrder().filter(id => removed.has(id)).reverse()
}

class SetCopiesPayloadCommand implements Command {
  readonly label = 'bodyCopiesPayload'
  private prior?: Record<string, unknown>
  private readonly id: string
  private readonly payload: Record<string, unknown>
  constructor(id: string, payload: Record<string, unknown>) { this.id = id; this.payload = payload }
  do(dag: FeatureDag): void { this.prior = dag.setPayload(this.id, this.payload) }
  undo(dag: FeatureDag): void { if (this.prior) dag.setPayload(this.id, this.prior) }
  serialize(): unknown { return { type: this.label, id: this.id, payload: this.payload } }
}

/** Commands are constructed before execution, and CompositeCommand rolls back
 * every completed mutation if allocation, insertion or dependency checks fail. */
export function bodyCopiesCommand(dag: FeatureDag, groupId: string, raw: Record<string, unknown>): CompositeCommand {
  const p = parseBodyCopiesPayload(raw)
  if (!p) throw new Error('Invalid body copies distribution')
  const source = dag.getNode(p.sourceBodyId)
  if (!source || source.kind === 'datum' || source.kind === 'sketch' || source.payload.opType === 'bodyCopies' || dag.isEffectivelySuppressed(source.id) || dag.isRolledBack(source.id)) throw new Error('Body copies needs an available source body')
  if (p.sourceBodyId === groupId || (dag.has(groupId) && dag.transitiveConsumersOf(groupId).includes(p.sourceBodyId))) throw new Error('Body copies source would create a cycle')
  const prior = dag.getNode(groupId)
  if (prior && !parseBodyCopiesPayload(prior.payload)) throw new Error('Not a body copies group')
  const priorPayload = prior && parseBodyCopiesPayload(prior.payload)
  const generations = { ...p.memberGenerations, ...priorPayload?.memberGenerations }
  for (let slot = p.count; slot < (priorPayload?.count ?? p.count); slot++) generations[slot] = (generations[slot] ?? 0) + 1
  if (Object.keys(generations).length) p.memberGenerations = generations
  const commands: Command[] = bodyCopiesRemovedIds(dag, groupId, p.count).map(id => new RemoveNodeCommand(id))
  const insert = (input: import('../dag').DagNodeInput): Command =>
    dag.getRollbackMarker().kind === 'end' ? new InsertNodeCommand(input) : new InsertAtMarkerCommand(input)
  if (prior) {
    commands.push(new SetConsumesCommand(groupId, [p.sourceBodyId]), new SetCopiesPayloadCommand(groupId, { ...p }))
  } else commands.push(insert({ id: groupId, kind: 'feature', consumes: [p.sourceBodyId], payload: { ...p } }))
  for (let slot = 1; slot < p.count; slot++) {
    const input = bodyCopyMemberInput(groupId, p, slot)
    const existing = dag.getNode(input.id)
    if (existing) {
      const t = existing.payload.transform as { groupId?: string; slot?: number } | undefined
      if (t?.groupId !== groupId || t.slot !== slot) throw new Error('Body copy member identity is already in use')
      commands.push(new SetConsumesCommand(input.id, input.consumes), new SetCopiesPayloadCommand(input.id, input.payload), new SetSuppressedCommand(input.id, input.suppressed))
    } else commands.push(insert(input), new SetSuppressedCommand(input.id, input.suppressed))
  }
  return new CompositeCommand(commands, 'bodyCopies')
}

export interface CopiesReplayDeps {
  client: { transformBody?(req: TransformBodyRequest): Promise<OpResult>; dispose(body: BodyHandle): Promise<unknown> }
  lookupLiveBody(id: string): BodyHandle | undefined
  refusalText(): string
}
// A group builds into a private staging pool. No child is published unless
// every active transform succeeded. A failed edit retains the last good row.
const prepared = new WeakMap<FeatureDag, Map<string, Map<string, OpResult>>>()
const failure = (reason: string): OpResult => ({ ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason } }] })
export async function replayBodyCopiesGroup(dag: FeatureDag, node: DagNodeSnapshot, deps: CopiesReplayDeps): Promise<OpResult> {
  let groups = prepared.get(dag)
  if (!groups) { groups = new Map(); prepared.set(dag, groups) }
  const stale = groups.get(node.id)
  groups.delete(node.id)
  if (stale) for (const r of stale.values()) if (r.body !== undefined) await deps.client.dispose(r.body)
  const p = parseBodyCopiesPayload(node.payload)
  if (!p || !node.consumes.includes(p.sourceBodyId)) return failure(deps.refusalText())
  const source = deps.lookupLiveBody(p.sourceBodyId)
  if (!source || !deps.client.transformBody) return failure(deps.refusalText())
  const pending = new Map<string, OpResult>()
  try {
    for (let slot = 1; slot < p.count; slot++) {
      const id = bodyCopyMemberId(node.id, slot)
      const child = dag.getNode(id)
      const t = child?.payload.transform as { kind?: string; groupId?: string; slot?: number } | undefined
      if (!child || t?.kind !== 'linearMember' || t.groupId !== node.id || t.slot !== slot || child.payload.sourceBodyId !== p.sourceBodyId || child.payload.result !== 'copy' || !child.consumes.includes(node.id) || !child.consumes.includes(p.sourceBodyId) || child.suppressed !== p.suppressedSlots.includes(slot)) throw new Error(deps.refusalText())
      if (p.suppressedSlots.includes(slot) || dag.isRolledBack(id)) continue
      const delta = bodyCopyDelta(p, slot)
      if (![delta.x, delta.y, delta.z].every(Number.isFinite)) throw new Error(deps.refusalText())
      const result = await deps.client.transformBody({ featureId: bodyCopyTopologyId(id, p.memberGenerations?.[slot] ?? 0), body: source, transform: { kind: 'translate', delta }, identity: 'copy' })
      if (result.body !== undefined) pending.set(id, result)
      if (!result.ok || result.body === undefined || result.diagnostics.some(d => d.severity === 'error')) throw new Error(deps.refusalText())
    }
    groups.set(node.id, pending)
    return { ok: true, diagnostics: [] }
  } catch (err) {
    for (const r of pending.values()) if (r.body !== undefined) await deps.client.dispose(r.body)
    return failure(err instanceof Error ? err.message : deps.refusalText())
  }
}
export function takePreparedBodyCopy(dag: FeatureDag, groupId: string, memberId: string): OpResult | undefined {
  const pool = prepared.get(dag)?.get(groupId)
  const result = pool?.get(memberId)
  pool?.delete(memberId)
  return result
}
export function bodyCopyDelta(p: BodyCopiesPayloadV1, slot: number): Vec3 {
  const n = slot * p.spacingMm
  return { x: n * p.direction.value.x, y: n * p.direction.value.y, z: n * p.direction.value.z }
}

/** Same body identity, fresh topology after delete/regrow; old CAM keys stay lost. */
export function bodyCopyTopologyId(memberId: string, generation: number): string {
  return generation === 0 ? memberId : `${memberId}-generation-${generation}`
}
