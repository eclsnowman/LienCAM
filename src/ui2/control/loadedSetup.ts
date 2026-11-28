// W5 (workflow plan decision 4): which bed and setup the program loaded in Control came from, read
// from what the program says: the run context bound to a posted program (Send to Control, Load ▸
// Setup) or the setups of a staged toolpath program. A plain G-code file names no setup.
import { bedOfSetup } from '../../lib/project/beds'
import type { Project } from '../../types'
import type { ProgramContextV1 } from '../../lib/machine/programContext'
import type { StagedProgramView } from '../../store/machineControlStore'

/** A setup the loaded program came from: its id and the name it had when it was posted. */
export interface LoadedSetup { readonly id: string; readonly name: string }

/** The setups the loaded program came from, in program order; empty for a plain file. */
export function loadedSetupsOf(context: ProgramContextV1 | null, staged: StagedProgramView | null): LoadedSetup[] {
  if (context) {
    const listed = context.setups && context.setups.length > 0 ? context.setups.map(s => s.setup) : [context.setup]
    return listed.map(s => ({ id: s.id, name: s.name }))
  }
  const out: LoadedSetup[] = []
  for (const s of staged?.setups ?? []) {
    if (s.setupId !== undefined && !out.some(o => o.id === s.setupId)) out.push({ id: s.setupId, name: s.setupName })
  }
  return out
}

type Words = (key: 'loadedSetup', values: { bed: string; setup: string }) => string

/** "Bed 1 · Setup A" (setups on one bed are listed after it). The names are today's: a setup
 *  renamed since the post reads by its new name; one deleted since keeps the name it was posted
 *  under, with no bed. Null when the program names no setup. */
export function loadedSetupLabel(project: Pick<Project, 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding'>, loaded: readonly LoadedSetup[], words: Words): string | null {
  if (loaded.length === 0) return null
  const groups: { bed: string | null; setups: string[] }[] = []
  for (const s of loaded) {
    const live = project.setups.find(x => x.id === s.id)
    const bed = live ? bedOfSetup(project, s.id)?.name ?? null : null
    const name = live?.name ?? s.name
    const group = groups.find(g => g.bed === bed)
    if (group) group.setups.push(name)
    else groups.push({ bed, setups: [name] })
  }
  return groups.map(g => (g.bed === null ? g.setups.join(', ') : words('loadedSetup', { bed: g.bed, setup: g.setups.join(', ') }))).join('; ')
}
