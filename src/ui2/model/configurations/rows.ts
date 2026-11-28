// B-05 slice 3b part 2: the runner that builds the body rows of the configurations placed copies
// use (store/configurationRows.ts holds the rules; store/configurationBodies.ts makes the shapes).
//
// Removing a row no copy uses any more, and pointing operations back at the history's rows, happen
// in the same write as the change that caused them (writeConfigState), so in the same undo step.
// Building a row takes the kernel, so it runs after: when the project changes, every configuration
// a copy uses whose rows are missing or were built from another history or other values is built
// again and landed without an undo step of its own (it is derived from what the step already holds).
// Until it lands, compute refuses that copy's operations by name; it never cuts other rows.
import { useCamStore } from '../../../store'
import { configurationBodiesHeadless } from '../../../store/configurationBodies'
import {
  configurationKey, documentConfigurationOf, hasCurrentRows, isConfigurationRow, landConfigurationRows, wantedConfigurations,
  withConfigurationRows,
} from '../../../store/configurationRows'

let running: Promise<void> | null = null

/** The key, or undefined when the part's document cannot be read here (its copies keep refusing). */
function keyOf(...args: Parameters<typeof configurationKey>): string | undefined {
  try { return configurationKey(...args) } catch { return undefined }
}
let again = false

/** Build what is missing or stale, then land it. Resolves when the rows are current. */
export function refreshConfigurationRows(): Promise<void> {
  if (running !== null) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        await buildOnce()
      } while (again)
    } finally {
      running = null
    }
  })()
  return running
}

async function buildOnce(): Promise<void> {
  // a copy removed another way (its link or setup deleted) leaves rows no copy uses: drop them
  const pruned = withConfigurationRows(useCamStore.getState().project)
  if (pruned !== useCamStore.getState().project) useCamStore.setState({ project: pruned })
  const wanted = wantedConfigurations(useCamStore.getState().project)
  for (const { modelItemId, configuration } of wanted.values()) {
    const key = keyOf(modelItemId, configuration)
    if (key === undefined || hasCurrentRows(useCamStore.getState().project, modelItemId, configuration.id, key)) continue
    let input
    try {
      input = await configurationBodiesHeadless(modelItemId, documentConfigurationOf(configuration))
    } catch (err) {
      // the copy's operations keep refusing by name; the reason goes to the console
      console.warn(`Configuration ${configuration.name}: ${err instanceof Error ? err.message : String(err)}`)
      continue
    }
    // land only what the project still wants, built from what it still holds
    const now = useCamStore.getState().project
    const still = wantedConfigurations(now).get(`${modelItemId}\u0000${configuration.id}`)
    if (still === undefined || keyOf(modelItemId, still.configuration) !== key) {
      again = true
      continue
    }
    useCamStore.setState(s => ({ project: landConfigurationRows(s.project, modelItemId, configuration.id, key, input) }))
  }
}

// Any project change may want another configuration's rows (a switch, a value edit, Undo, Redo,
// another project opened) or make one stale (an edit to the part's history). Nothing is wanted in a
// project with no switched copy, so this costs one walk of the setups' links there.
let timer: ReturnType<typeof setTimeout> | null = null
useCamStore.subscribe((s, prev) => {
  if (s.project === prev.project) return
  const linksMoved = s.project.setups !== prev.project.setups
    && (s.project.setups.length !== prev.project.setups.length || s.project.setups.some((st, i) => st.partLinks !== prev.project.setups[i].partLinks))
  if (s.project.geometry === prev.project.geometry && s.project.parts === prev.project.parts && !linksMoved) return
  if (wantedConfigurations(s.project).size === 0 && !s.project.geometry.some(isConfigurationRow)) return
  if (timer !== null) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void refreshConfigurationRows()
  }, 0)
})
