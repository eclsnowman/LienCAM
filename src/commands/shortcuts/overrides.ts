// WO-3376: every New UI command can take a key. The operator's keys live in ONE map
// (uiPrefs.commandShortcutOverrides, CommandShortcutOverrides), keyed by command id; the CAM rows
// of WO-3257 are command ids in it too (CAM_COMMAND_ID). This module is the one place that says
// what a command's key is now, which commands may take one, and whether a new key clashes.
//
// - A command's key: its stored key when it has one (null is none), else its default: the CAM
//   row's default for the CAM commands, else the key its declaration carries.
// - Jog, deadman and stop keys are not remappable here (WO-3180): a command whose id names one is
//   never listed and never takes a stored key.
// - Two commands clash when they share a key and can run in the same place: the same workspace,
//   or either is global. A clash is refused and names the other command; nothing is stolen.
import {
  CAM_COMMAND_ID, CAM_SHORTCUT_IDS, DEFAULT_CAM_BINDINGS, camBindingLabel, parseCamBinding,
  readCommandShortcutOverrides, type CommandShortcutOverrides,
} from '../../lib/shortcuts/camShortcutRegistry'
import type { CommandId, CommandPlace, CommandSpec, Shortcut } from '../types'
import { declaredShiftProblem, normalizeShortcut } from './spelling'

/** Machine motion stays out: jog, deadman and stop (E-stop, feed hold) are never remapped here. */
const MOTION = /(^|[.:-])(jog|deadman|estop|e-stop|stop|feedhold|feed-hold|hold)([.:-]|$)/i

/** The CAM rows' command ids: the classic key handler runs them (letters, Shift allowed). */
const CAM_COMMANDS: ReadonlyMap<CommandId, (typeof CAM_SHORTCUT_IDS)[number]> = new Map(
  CAM_SHORTCUT_IDS.map(id => [CAM_COMMAND_ID[id] as CommandId, id] as const),
)

export function isCamCommand(id: CommandId): boolean {
  return CAM_COMMANDS.has(id)
}

/** Whether the operator may give this command a key here (not jog, deadman or stop). */
export function isRemappable(id: CommandId): boolean {
  return !MOTION.test(id)
}

/** The command's key when nothing is stored for it. */
export function defaultShortcut(spec: Pick<CommandSpec, 'id' | 'shortcut'>): Shortcut | null {
  const cam = CAM_COMMANDS.get(spec.id)
  if (cam !== undefined) return camBindingLabel(DEFAULT_CAM_BINDINGS[cam])
  return spec.shortcut === undefined ? null : normalizeShortcut(spec.shortcut)
}

/** The stored bindings, or none when the stored map is absent or malformed. */
function storedBindings(stored: unknown): CommandShortcutOverrides['bindings'] {
  return readCommandShortcutOverrides(stored)?.bindings ?? {}
}

/** The command's key now: stored (null = none) or its default. */
export function effectiveShortcut(spec: Pick<CommandSpec, 'id' | 'shortcut'>, stored: unknown): Shortcut | null {
  if (!isRemappable(spec.id)) return defaultShortcut(spec)
  const own = storedBindings(stored)[spec.id]
  if (own === undefined) return defaultShortcut(spec)
  return own === null ? null : normalizeShortcut(own)
}

/** Whether a stored key overrides the command's default (a cleared key counts). */
export function isOverridden(id: CommandId, stored: unknown): boolean {
  return isRemappable(id) && storedBindings(stored)[id] !== undefined
}

function samePlace(a: CommandPlace, b: CommandPlace): boolean {
  return a === b || a === 'global' || b === 'global'
}

/** The first other command that already answers to `shortcut` where `spec` can run, or null. */
export function findShortcutConflict(
  specs: readonly Pick<CommandSpec, 'id' | 'shortcut' | 'place'>[], stored: unknown,
  spec: Pick<CommandSpec, 'id' | 'place'>, shortcut: Shortcut,
): CommandId | null {
  const key = normalizeShortcut(shortcut)
  for (const other of specs) {
    if (other.id === spec.id || !samePlace(other.place, spec.place)) continue
    if (effectiveShortcut(other, stored) === key) return other.id
  }
  return null
}

/** Why this key cannot be given to the command, or undefined when it can. */
export function shortcutProblem(id: CommandId, shortcut: Shortcut): 'motion' | 'letterOnly' | 'shift' | undefined {
  if (!isRemappable(id)) return 'motion'
  // the classic handler runs the CAM rows: a letter, Shift allowed
  if (isCamCommand(id) && parseCamBinding(normalizeShortcut(shortcut)) === null) return 'letterOnly'
  if (declaredShiftProblem(shortcut) !== undefined) return 'shift'
  return undefined
}

export type CommandShortcutEdit =
  | { readonly ok: true; readonly overrides: CommandShortcutOverrides }
  | { readonly ok: false; readonly conflictWith: CommandId }
  | { readonly ok: false; readonly problem: 'motion' | 'letterOnly' | 'shift' }

/** Give a command a key, clear it (null) or put its default back ('default'). A key another command
 *  answers to in the same place is refused and names that command; the stored map is unchanged. A
 *  malformed stored map is replaced by a fresh one. */
export function editCommandShortcut(
  specs: readonly Pick<CommandSpec, 'id' | 'shortcut' | 'place'>[], stored: unknown,
  spec: Pick<CommandSpec, 'id' | 'shortcut' | 'place'>, change: Shortcut | null | 'default',
): CommandShortcutEdit {
  if (!isRemappable(spec.id)) return { ok: false, problem: 'motion' }
  const bindings: CommandShortcutOverrides['bindings'] = { ...storedBindings(stored) }
  if (change === null) {
    bindings[spec.id] = null
    return { ok: true, overrides: { version: 1, bindings } }
  }
  const next = change === 'default' ? defaultShortcut(spec) : normalizeShortcut(change)
  if (next !== null) {
    if (change !== 'default') {
      const problem = shortcutProblem(spec.id, next)
      if (problem !== undefined) return { ok: false, problem }
    }
    const conflictWith = findShortcutConflict(specs, stored, spec, next)
    if (conflictWith !== null) return { ok: false, conflictWith }
  }
  if (change === 'default') delete bindings[spec.id]
  else bindings[spec.id] = next
  return { ok: true, overrides: { version: 1, bindings } }
}

/** The operator's keys in force for the shortcut manager: key -> command, for every command with a
 *  stored key (the CAM rows excepted: the classic handler runs them, so the manager never does). */
export function commandRemappedBindings(
  specs: readonly Pick<CommandSpec, 'id' | 'shortcut'>[], stored: unknown,
): Map<Shortcut, CommandId> {
  const out = new Map<Shortcut, CommandId>()
  for (const spec of specs) {
    if (isCamCommand(spec.id) || !isOverridden(spec.id, stored)) continue
    const key = effectiveShortcut(spec, stored)
    if (key !== null) out.set(key, spec.id)
  }
  return out
}

/** The manager options that read the one map at key time: the stored keys, and the commands that
 *  answer only to them (a cleared key leaves its command with none). Spread into
 *  createShortcutManager's options. */
export function commandShortcutSource(
  specs: () => readonly Pick<CommandSpec, 'id' | 'shortcut'>[], read: () => unknown,
) {
  return {
    remapped: () => commandRemappedBindings(specs(), read()),
    // read at key time too: which commands moved (a cleared key counts)
    remappedCommands: (): ReadonlySet<CommandId> => {
      const stored = read()
      return new Set(specs().filter(spec => !isCamCommand(spec.id) && isOverridden(spec.id, stored)).map(spec => spec.id))
    },
  }
}
