// Part configurations: what the screens read. A part's configurations (always at least one), the
// places it is used (one per placed copy: a part link of a setup), the configuration each place
// uses, and which of the part's steps are off in a configuration and why (binding rule 1).
import { partLinksOf, bedOfSetup } from '../../../lib/project/beds'
import type { Project, Setup } from '../../../types'
import type { PartHistoryStep } from '../../../types/partConfigurations'
import { setupLetter } from '../partsLibraryModel'
import { DEFAULT_CONFIGURATION_ID, type ConfigState, type PartConfiguration, type PartConfigurationSet } from './state'

/** The set a part has before any configuration is made: one, the default. */
export function startingSet(defaultName: string): PartConfigurationSet {
  return { configurations: [{ id: DEFAULT_CONFIGURATION_ID, name: defaultName, valueOverrides: {}, suppressedStepIds: [] }], defaultConfigurationId: DEFAULT_CONFIGURATION_ID }
}

export function configurationsOf(state: ConfigState, partId: string, defaultName: string): PartConfigurationSet {
  return state.parts[partId] ?? startingSet(defaultName)
}

export function defaultOf(set: PartConfigurationSet): PartConfiguration {
  return set.configurations.find(c => c.id === set.defaultConfigurationId) ?? set.configurations[0]
}

/** A placed copy's key: the setup that holds the link and the link. A flipped setup that borrows
 *  its first setup's links shares that setup's copies (it is the same workpiece turned over). */
export function instanceKey(project: Pick<Project, 'setups'>, setupId: string, linkId: string): string {
  let setup = project.setups.find(s => s.id === setupId)
  for (let depth = 0; setup !== undefined && !Array.isArray(setup.partLinks) && setup.flipOf !== undefined && depth < 8; depth++) {
    const first = project.setups.find(s => s.id === setup?.flipOf?.setupId)
    if (first === undefined) break
    setup = first
  }
  return `${setup?.id ?? setupId}/${linkId}`
}

/** One place a part is used: a link in a setup. */
export interface PartPlace {
  readonly setupId: string
  readonly linkId: string
  readonly key: string
  readonly letter: string
  readonly setupName: string
  readonly bedName: string
  /** A flipped setup (the same workpiece turned over). */
  readonly flip: boolean
}

type PlaceProject = Pick<Project, 'setups' | 'geometry' | 'workholding' | 'stocks' | 'beds'>

/** Every place `partId` is used, in setup order. A model item is linked by its id; its body rows
 *  stand for it too. */
export function placesOf(project: PlaceProject, partId: string): PartPlace[] {
  const ids = new Set([partId, ...project.geometry.filter(g => g.modelItemId === partId).map(g => g.id)])
  const out: PartPlace[] = []
  project.setups.forEach((setup: Setup, i) => {
    for (const link of partLinksOf(project as Project, setup)) {
      if (!ids.has(link.partId)) continue
      out.push({
        setupId: setup.id, linkId: link.id, key: instanceKey(project, setup.id, link.id), letter: setupLetter(i),
        setupName: setup.name, bedName: bedOfSetup(project as Project, setup.id)?.name ?? '', flip: setup.flipOf !== undefined,
      })
    }
  })
  return out
}

/** The configuration a place uses: its own choice while the part still has it, else the default. */
export function configurationOfPlace(state: ConfigState, set: PartConfigurationSet, key: string): PartConfiguration {
  const chosen = state.instances[key]
  return set.configurations.find(c => c.id === chosen) ?? defaultOf(set)
}

/** How many places use each configuration. */
export function placeCounts(state: ConfigState, set: PartConfigurationSet, places: readonly PartPlace[]): Map<string, number> {
  const counts = new Map(set.configurations.map(c => [c.id, 0]))
  for (const p of places) {
    const id = configurationOfPlace(state, set, p.key).id
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** A history step as the screens read it: PartHistoryStep's id and name, and its upstream steps
 *  when the model view knows them. */
export type StepRef = Readonly<Pick<PartHistoryStep, 'id' | 'name'>> & { readonly consumes?: readonly string[] }

/** Is a step on in a configuration, and if it is off because a step it uses is off, which one.
 *  Binding rule 1: a step that depends on a switched-off step goes off with it, and says why. */
export type StepState = { readonly on: true } | { readonly on: false; readonly because?: StepRef }

export function stepStates(steps: readonly StepRef[], config: Pick<PartConfiguration, 'suppressedStepIds'>): Map<string, StepState> {
  const off = new Set(config.suppressedStepIds)
  const byId = new Map(steps.map(s => [s.id, s]))
  const out = new Map<string, StepState>()
  const visit = (step: StepRef, seen: Set<string>): StepState => {
    const known = out.get(step.id)
    if (known !== undefined) return known
    if (off.has(step.id)) { out.set(step.id, { on: false }); return { on: false } }
    let result: StepState = { on: true }
    for (const id of step.consumes ?? []) {
      const up = byId.get(id)
      if (up === undefined || seen.has(id)) continue
      const upState = visit(up, new Set([...seen, id]))
      if (!upState.on) { result = { on: false, because: upState.because ?? up }; break }
    }
    out.set(step.id, result)
    return result
  }
  for (const s of steps) visit(s, new Set([s.id]))
  return out
}
