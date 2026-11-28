// Part configurations (shared-parts lane, approved plan "Part configurations"): the screens' copy of
// a part's configurations and of the configuration each placed copy uses.
//
// The data shape is WO-3356 (src/types/partConfigurations.ts). A part's configurations are the
// fields `configurations` and `defaultConfigurationId` of its record, Project.parts. B-05 slice 2:
// a placed copy's choice is its part link's `configurationId` (src/types/beds.ts; absent = the
// part's default). Both are in the project, so they are saved with it, and one project undo step
// restores both copies' choices with everything else.
import { useSyncExternalStore } from 'react'
import { textFor } from '../../../i18n'
import { DEFAULT_CONFIGURATION_ID, partRecordOf, withPartRecord } from '../../../lib/project/parts'
import { useCamStore } from '../../../store'
import type { Project } from '../../../types'
import type { PartDefinition, PartInstance } from '../../../types/partConfigurations'
import { withPartLinkPatched } from '../../../lib/project/partLinks'
import { withConfigurationRows } from '../../../store/configurationRows'
import './rows'

export type { PartConfiguration } from '../../../types/partConfigurations'

/** A part's configurations: the PartDefinition fields of that name; there is always at least one. */
export type PartConfigurationSet = Pick<PartDefinition, 'configurations' | 'defaultConfigurationId'>

export interface ConfigState {
  /** Part id (a model item id or a geometry row id) -> its configurations, once it has more than
   *  the one every part starts with. */
  readonly parts: Readonly<Record<string, PartConfigurationSet>>
  /** Instance key (instanceKey) -> configuration id: PartInstance.configurationId. Absent = a place
   *  never switched, which uses the part's default. */
  readonly instances: Readonly<Record<string, PartInstance['configurationId']>>
}

export { DEFAULT_CONFIGURATION_ID }
export const EMPTY_CONFIG_STATE: ConfigState = { parts: {}, instances: {} }

type Instances = ConfigState['instances']
let editing: Readonly<Record<string, string>> = {}
const listeners = new Set<() => void>()
const tell = () => { for (const l of listeners) l() }

let cache: { records: Project['parts']; setups: Project['setups'] | undefined; value: ConfigState } = { records: undefined, setups: undefined, value: EMPTY_CONFIG_STATE }

/** The placed copies' choices, read off the setups' saved part links (instanceKey's `setup/link`). */
function instancesOf(setups: Project['setups']): Instances {
  const out: Record<string, string> = {}
  for (const setup of setups) {
    if (!Array.isArray(setup.partLinks)) continue
    for (const link of setup.partLinks) if (link.configurationId !== undefined) out[`${setup.id}/${link.id}`] = link.configurationId
  }
  return out
}

/** The configurations now: every part record's set, and the placed copies' choices. */
export function configState(): ConfigState {
  const { parts: records, setups } = useCamStore.getState().project
  if (cache.records !== records || cache.setups !== setups) {
    const parts: Record<string, PartConfigurationSet> = {}
    for (const r of records ?? []) parts[r.id] = { configurations: r.configurations, defaultConfigurationId: r.defaultConfigurationId }
    cache = { records, setups, value: { parts, instances: instancesOf(setups) } }
  }
  return cache.value
}

/** The setups with each placed copy's choice written on its link (a link it leaves out goes back to
 *  the part's default, no key). Setups whose links already match come back as they were. */
function setupsWith(project: Project, instances: Instances): Project['setups'] {
  const current = instancesOf(project.setups)
  const keys = new Set([...Object.keys(current), ...Object.keys(instances)])
  if ([...keys].every(k => current[k] === instances[k])) return project.setups
  return project.setups.map(setup => {
    const ids = new Set<string>()
    for (const k of keys) if (k.startsWith(`${setup.id}/`) && current[k] !== instances[k]) ids.add(k.slice(setup.id.length + 1))
    if (ids.size === 0) return setup
    let links = setup.partLinks
    for (const linkId of ids) {
      links = withPartLinkPatched(project, { ...setup, partLinks: links }, linkId, { configurationId: instances[`${setup.id}/${linkId}`] ?? null })
    }
    return { ...setup, partLinks: links }
  })
}

/** Replace the configurations (callers record the project undo step first). A part's set goes on
 *  its record (made when it has none); a part `next` leaves out goes back to its one default. */
export function writeConfigState(next: ConfigState): void {
  if (next === configState()) return
  const project = useCamStore.getState().project
  const defaultName = textFor('ui2-design.configs')('defaultName')
  let records = project.parts
  const ids = new Set([...(records ?? []).map(r => r.id), ...Object.keys(next.parts)])
  for (const id of ids) {
    const record = partRecordOf(project, id, defaultName)
    const set = next.parts[id] ?? partRecordOf({ ...project, parts: [] }, id, defaultName)
    if (record.configurations === set.configurations && record.defaultConfigurationId === set.defaultConfigurationId) continue
    const changed: PartDefinition = { ...record, configurations: set.configurations, defaultConfigurationId: set.defaultConfigurationId }
    records = withPartRecord(records, changed)
  }
  const setups = setupsWith(project, next.instances)
  // B-05: in the same write (so the same undo step), drop the configuration rows no copy uses now
  // and point each copy's operations at its configuration's rows (store/configurationRows)
  if (records !== project.parts || setups !== project.setups) useCamStore.setState(s => ({ project: withConfigurationRows({ ...s.project, parts: records, setups }) }))
  tell()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useConfigState(): ConfigState {
  return useSyncExternalStore(subscribe, configState, configState)
}

/** Which configuration Design is editing for each part (screen state, not undone). */
export function editingOf(partId: string): string | undefined {
  return editing[partId]
}

export function setEditing(partId: string, configurationId: string): void {
  if (editing[partId] === configurationId) return
  editing = { ...editing, [partId]: configurationId }
  tell()
}

export function useEditingOf(partId: string | null): string | undefined {
  const get = () => (partId === null ? undefined : editing[partId])
  return useSyncExternalStore(subscribe, get, get)
}

/** Back to no configurations (a test's fresh start). */
export function resetConfigurations(): void {
  editing = {}
  const project = useCamStore.getState().project
  const setups = setupsWith(project, {})
  if (project.parts !== undefined || setups !== project.setups) useCamStore.setState(s => ({ project: withConfigurationRows({ ...s.project, parts: undefined, setups }) }))
  tell()
}

// Another project: Design's editing choice is per project. (The placed copies' choices live on the
// project's links, so Undo, Redo and a project switch bring them with it.)
useCamStore.subscribe((s, prev) => {
  if (s.project.id !== prev.project.id) {
    editing = {}
    tell()
    return
  }
  if (s.project.parts !== prev.project.parts || s.project.setups !== prev.project.setups) tell()
})
