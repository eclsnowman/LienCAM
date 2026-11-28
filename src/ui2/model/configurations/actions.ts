// Part configurations: the changes the screens make, each one project undo step, following the
// Architect's binding rules for the lane:
//  - New configuration copies the one being edited (its values and switched-off steps);
//  - only values in the parameter table are overridden (rule 6), and a step switched off takes the
//    steps that use it with it (rule 1, read by model.stepStates);
//  - deleting a configuration that placed copies use moves them to the default first, and only on
//    the operator's say-so (rule 4: the screen lists them and offers "Move them to <default>");
//  - switching a placed copy's configuration is one undo step and marks that setup's operations
//    out of date with "Part changed" (rule 5).
import { textFor } from '../../../i18n'
import { operatorText } from '../../../i18n/locales/en/console-and-operator-messages'
import { applyConfiguration, switchedOffPick } from '../../../doc'
import { collectDocumentArchive, LEGACY_MODEL_ITEM_ID } from '../../../doc/documentHolder'
import { loadDocumentArchive } from '../../../doc/persist/format'
import { featureDisplayName } from '../../../lib/operatorLabels'
import { useCamStore } from '../../../store'
import type { Operation, Setup } from '../../../types'
import { configurationsOf, configurationOfPlace, defaultOf, placesOf, type PartPlace } from './model'
import { configState, editingOf, setEditing, writeConfigState, type ConfigState, type PartConfiguration, type PartConfigurationSet } from './state'

const words = () => textFor('ui2-design.configs')
const defaultName = () => words()('defaultName')

export function setOf(partId: string): PartConfigurationSet {
  return configurationsOf(configState(), partId, defaultName())
}

/** The configuration Design edits for `partId`: the one picked in the part bar, else the default. */
export function editingConfiguration(partId: string): PartConfiguration {
  const set = setOf(partId)
  const id = editingOf(partId)
  return set.configurations.find(c => c.id === id) ?? defaultOf(set)
}

/** Record one undo step, then write `next`. */
function commit(next: ConfigState): void {
  useCamStore.getState().pushHistory()
  writeConfigState(next)
}

function withSet(state: ConfigState, partId: string, set: PartConfigurationSet): ConfigState {
  return { ...state, parts: { ...state.parts, [partId]: set } }
}

function patchConfig(partId: string, id: string, patch: (c: PartConfiguration) => PartConfiguration): void {
  const set = setOf(partId)
  if (!set.configurations.some(c => c.id === id)) return
  commit(withSet(configState(), partId, { ...set, configurations: set.configurations.map(c => (c.id === id ? patch(c) : c)) }))
}

/** A name no configuration of the set has yet: "Configuration 2", "Configuration 3", ... */
function freshName(set: PartConfigurationSet): string {
  const taken = new Set(set.configurations.map(c => c.name))
  for (let n = set.configurations.length + 1; ; n++) {
    const name = words()('newName', { n })
    if (!taken.has(name)) return name
  }
}

/** New configuration: a copy of the one being edited, which Design then edits. Returns its id. */
export function newConfiguration(partId: string): string {
  const set = setOf(partId)
  const from = editingConfiguration(partId)
  const id = crypto.randomUUID()
  const made: PartConfiguration = { id, name: freshName(set), valueOverrides: { ...from.valueOverrides }, suppressedStepIds: [...from.suppressedStepIds] }
  commit(withSet(configState(), partId, { ...set, configurations: [...set.configurations, made] }))
  setEditing(partId, id)
  return id
}

export function renameConfiguration(partId: string, id: string, name: string): void {
  const trimmed = name.trim()
  if (trimmed === '') return
  patchConfig(partId, id, c => (c.name === trimmed ? c : { ...c, name: trimmed }))
}

/** Make `id` the configuration new places start with. Places already placed keep the one they use. */
export function makeDefault(partId: string, id: string): void {
  const set = setOf(partId)
  if (set.defaultConfigurationId === id || !set.configurations.some(c => c.id === id)) return
  const state = configState()
  const instances = { ...state.instances }
  for (const p of placesOf(useCamStore.getState().project, partId)) instances[p.key] = configurationOfPlace(state, set, p.key).id
  commit({ parts: { ...state.parts, [partId]: { ...set, defaultConfigurationId: id } }, instances })
}

/** Override one parameter in one configuration, by the parameter's id (`param:<name>`,
 *  paramNodeId); null or empty takes the override away. Only parameters are overridable
 *  (binding rule 6). */
export function setOverride(partId: string, id: string, parameterId: string, expression: string | null): void {
  patchConfig(partId, id, c => {
    const { [parameterId]: _, ...rest } = c.valueOverrides
    const value = expression?.trim() ?? ''
    return { ...c, valueOverrides: value === '' ? rest : { ...rest, [parameterId]: value } }
  })
}

/** Switch a step on or off in one configuration. */
export function setStepOn(partId: string, id: string, stepId: string, on: boolean): void {
  patchConfig(partId, id, c => {
    const has = c.suppressedStepIds.includes(stepId)
    if (has === !on) return c
    return { ...c, suppressedStepIds: on ? c.suppressedStepIds.filter(s => s !== stepId) : [...c.suppressedStepIds, stepId] }
  })
}

/** The places that use configuration `id` of `partId`. */
export function placesUsing(partId: string, id: string): PartPlace[] {
  const project = useCamStore.getState().project
  const set = setOf(partId)
  return placesOf(project, partId).filter(p => configurationOfPlace(configState(), set, p.key).id === id)
}

/** Can configuration `id` be deleted at all? Not the last one: a part always has one. */
export function canDelete(partId: string): boolean {
  return setOf(partId).configurations.length > 1
}

/** Delete configuration `id`. Places that use it move to the default (another one when `id` is the
 *  default) in the same undo step; the screen asks first when there are any (binding rule 4).
 *  Returns false when nothing was deleted. */
export function deleteConfiguration(partId: string, id: string): boolean {
  const set = setOf(partId)
  if (!canDelete(partId) || !set.configurations.some(c => c.id === id)) return false
  const configurations = set.configurations.filter(c => c.id !== id)
  const defaultConfigurationId = set.defaultConfigurationId === id ? configurations[0].id : set.defaultConfigurationId
  const state = configState()
  const moved = placesUsing(partId, id)
  const instances = { ...state.instances }
  for (const p of moved) instances[p.key] = defaultConfigurationId
  // a place that used it now uses the default, and its setup's paths are out of date
  if (moved.length > 0) {
    const from = set.configurations.find(c => c.id === id)?.name ?? id
    const to = configurations.find(c => c.id === defaultConfigurationId)!
    markOutdated(new Set(moved.map(p => p.setupId)), switched(partId, from, to.name), pickRefusals(partId, from, to))
  }
  else useCamStore.getState().pushHistory()
  writeConfigState({ parts: { ...state.parts, [partId]: { configurations, defaultConfigurationId } }, instances })
  if (editingOf(partId) === id) setEditing(partId, defaultConfigurationId)
  return true
}

/** The configuration a placed copy uses. */
export function configurationOfLink(partId: string, setupId: string, linkId: string): PartConfiguration {
  const project = useCamStore.getState().project
  const place = placesOf(project, partId).find(p => p.setupId === setupId && p.linkId === linkId)
  const set = setOf(partId)
  return place === undefined ? defaultOf(set) : configurationOfPlace(configState(), set, place.key)
}

/** Make unique: a configuration for one place only, a copy of the one it uses now (so its shape
 *  and toolpaths do not change), which that place then uses. One undo step. Returns its id. */
export function makeUnique(partId: string, setupId: string, linkId: string): string | null {
  const project = useCamStore.getState().project
  const set = setOf(partId)
  const place = placesOf(project, partId).find(p => p.setupId === setupId && p.linkId === linkId)
  if (place === undefined) return null
  const state = configState()
  const from = configurationOfPlace(state, set, place.key)
  const taken = new Set(set.configurations.map(c => c.name))
  let name: string = words()('uniqueName', { name: place.setupName })
  for (let n = 2; taken.has(name); n++) name = words()('uniqueNameN', { name: place.setupName, n })
  const id = crypto.randomUUID()
  const made: PartConfiguration = { id, name, valueOverrides: { ...from.valueOverrides }, suppressedStepIds: [...from.suppressedStepIds] }
  commit({
    parts: { ...state.parts, [partId]: { ...set, configurations: [...set.configurations, made] } },
    instances: { ...state.instances, [place.key]: id },
  })
  return id
}

/** B-05: the reason a configuration switch gives ("Bracket switched from Long to Short"). */
function switched(partId: string, from: string, to: string): Extract<Operation['outdatedReason'], { kind: 'configuration' }> {
  const project = useCamStore.getState().project
  const partName = project.modelItems?.find(m => m.id === partId)?.name ?? project.geometry.find(g => g.id === partId)?.name ?? partId
  return { kind: 'configuration', partName, from, to }
}

/** Record one undo step and mark the computed operations of `setupIds` (and of the setups flipped
 *  from them) out of date: the part they cut changed. */
function markOutdated(
  setupIds: ReadonlySet<string>,
  reason: NonNullable<Operation['outdatedReason']> = { kind: 'parts' },
  refusal?: (op: Operation) => string | null | undefined,
): void {
  const s = useCamStore.getState()
  s.pushHistory()
  const hit = (setup: Setup) => setupIds.has(setup.id) || (setup.flipOf !== undefined && setupIds.has(setup.flipOf.setupId))
  const stale = (op: Operation): Operation => (op.status === 'ready' || op.status === 'outdated'
    ? { ...op, status: 'outdated', outdatedReason: reason }
    : op)
  // B-05 slice 3: a pick the new configuration no longer makes is refused by name on the op (it keeps
  // its last toolpath, outdated); null clears an earlier configuration refusal, undefined leaves it
  const noted = (op: Operation): Operation => {
    const note = refusal?.(op)
    if (note === undefined) return op
    if (note === null) return op.modelReferenceNote === undefined ? op : { ...op, modelReferenceNote: undefined }
    return { ...op, modelReferenceNote: note }
  }
  useCamStore.setState(st => ({
    project: {
      ...st.project,
      updatedAt: new Date().toISOString(),
      setups: st.project.setups.map(setup => (hit(setup) ? { ...setup, operations: setup.operations.map(op => noted(stale(op))) } : setup)),
    },
  }))
}

/**
 * B-05 slice 3: for each operation, the sentence that refuses a pick on a step `to` switches off
 * ("Pocket 1 uses a face of Fillet 2, which is off in Short. Pick another face, or use Long."), null
 * for an operation whose picks on this part all still exist, undefined for one with no pick on it.
 * Reads the part's saved history; with none held here it refuses nothing.
 */
export function pickRefusals(partId: string, from: string, to: PartConfiguration): (op: Operation) => string | null | undefined {
  const bytes = collectDocumentArchive(partId)
  if (bytes === undefined) return () => undefined
  const dag = loadDocumentArchive(bytes).dag
  if (!applyConfiguration(dag, { name: to.name, expressions: {}, suppressedStepIds: to.suppressedStepIds }).ok) return () => undefined
  return (op) => {
    const refs = (op.modelReferences ?? []).filter(ref => (ref.modelItemId ?? LEGACY_MODEL_ITEM_ID) === partId)
    if (refs.length === 0) return undefined
    for (const ref of refs) {
      const off = switchedOffPick(dag, ref.stableIds)
      if (off === undefined) continue
      const step = featureDisplayName(off.stepId, dag.getNode(off.stepId)?.payload ?? {})
      const key = off.kind === 'face' ? 'configurationPickOffFace' : 'configurationPickOffEdge'
      return operatorText(key, { op: op.name, step, to: to.name, from })
    }
    return null
  }
}

/** Switch the configuration of one placed copy: one undo step that marks that setup's operations
 *  out of date (binding rule 5). False when nothing changed. */
export function switchConfiguration(partId: string, setupId: string, linkId: string, id: string): boolean {
  const project = useCamStore.getState().project
  const set = setOf(partId)
  const place = placesOf(project, partId).find(p => p.setupId === setupId && p.linkId === linkId)
  if (place === undefined || !set.configurations.some(c => c.id === id)) return false
  const state = configState()
  if (configurationOfPlace(state, set, place.key).id === id) return false
  const to = set.configurations.find(c => c.id === id)!
  const from = configurationOfPlace(state, set, place.key).name
  markOutdated(new Set([place.key.slice(0, place.key.indexOf('/'))]), switched(partId, from, to.name), pickRefusals(partId, from, to))
  writeConfigState({ ...state, instances: { ...state.instances, [place.key]: id } })
  return true
}
