// WO-3257: the three non-motion CAM shortcuts the operator can remap. WO-3376: they live in the
// one map of every command's keys (CommandShortcutOverrides), under their command ids.
//
// Pure data and functions: no store, no DOM, no React. useGlobalShortcuts asks
// matchCamShortcut which action a key press means; Settings edits the bindings;
// Help, the printable map and the tooltip hints all read effectiveCamBindings.
// Jog, transport, sketch, history and delete keys are not in this registry.

export type CamShortcutId = 'computeOperationToolpath' | 'computeAllToolpaths' | 'openModal:new-operation'

/** One chord: a lowercase letter, optionally with Shift. */
export interface CamShortcutBinding {
  key: string
  shift: boolean
}

/** WO-3376: the ONE stored map of the operator's keys, for every command (the CAM rows are command
 *  ids too, CAM_COMMAND_ID). A key is the command layer's Shortcut spelling ('G', 'Shift+G',
 *  'Mod+K'); null is unassigned; a command with no entry keeps its default. uiPrefs keeps it as
 *  commandShortcutOverrides. */
export interface CommandShortcutOverrides {
  version: 1
  bindings: Partial<Record<string, string | null>>
}

export type EffectiveCamBindings = Record<CamShortcutId, CamShortcutBinding | null>

export const CAM_SHORTCUT_IDS: readonly CamShortcutId[] = [
  'computeOperationToolpath',
  'computeAllToolpaths',
  'openModal:new-operation',
]

/** WO-3376: the command each CAM row is, in the one map (the New UI's Toolpath commands). */
export const CAM_COMMAND_ID: Readonly<Record<CamShortcutId, string>> = Object.freeze({
  computeOperationToolpath: 'toolpath.generate',
  computeAllToolpaths: 'toolpath.generateAll',
  'openModal:new-operation': 'toolpath.newOperation',
})

export const DEFAULT_CAM_BINDINGS: Readonly<EffectiveCamBindings> = Object.freeze({
  computeOperationToolpath: Object.freeze({ key: 'g', shift: false }),
  computeAllToolpaths: Object.freeze({ key: 'g', shift: true }),
  'openModal:new-operation': Object.freeze({ key: 'n', shift: false }),
})

const LETTER = /^[a-z]$/

/** A CAM row's stored key read back as its chord: 'G' or 'Shift+G' (a letter, Shift allowed). */
export function parseCamBinding(text: string): CamShortcutBinding | null {
  const m = /^(Shift\+)?([A-Z])$/.exec(text)
  return m === null ? null : { key: m[2].toLowerCase(), shift: m[1] !== undefined }
}

function sameChord(a: CamShortcutBinding, b: CamShortcutBinding): boolean {
  return a.key === b.key && a.shift === b.shift
}

function resolve(bindings: CommandShortcutOverrides['bindings']): EffectiveCamBindings {
  const out = {} as EffectiveCamBindings
  for (const id of CAM_SHORTCUT_IDS) {
    const own = bindings[CAM_COMMAND_ID[id]]
    const parsed = typeof own === 'string' ? parseCamBinding(own) : null
    out[id] = own === undefined ? { ...DEFAULT_CAM_BINDINGS[id]! } : parsed
  }
  return out
}

/** The first row (registry order) that already uses this chord, other than `except`. */
export function findCamShortcutConflict(
  effective: EffectiveCamBindings,
  except: CamShortcutId,
  chord: CamShortcutBinding,
): CamShortcutId | null {
  for (const id of CAM_SHORTCUT_IDS) {
    if (id === except) continue
    const other = effective[id]
    if (other !== null && sameChord(other, chord)) return id
  }
  return null
}

/** The stored map if it is well formed (every key a non-empty string or null, each CAM row a
 *  letter chord) and gives no chord to two CAM rows; null when it is not. */
export function readCommandShortcutOverrides(raw: unknown): CommandShortcutOverrides | null {
  if (raw === null || typeof raw !== 'object') return null
  const blob = raw as Record<string, unknown>
  if (blob.version !== 1) return null
  const bindings = blob.bindings
  if (bindings === null || typeof bindings !== 'object' || Array.isArray(bindings)) return null
  const entries = Object.entries(bindings as Record<string, unknown>)
  for (const [, value] of entries) {
    if (value !== null && (typeof value !== 'string' || value.length === 0)) return null
  }
  const own = Object.fromEntries(entries) as Record<string, string | null>
  for (const id of CAM_SHORTCUT_IDS) {
    const value = own[CAM_COMMAND_ID[id]]
    if (typeof value === 'string' && parseCamBinding(value) === null) return null
  }
  const overrides: CommandShortcutOverrides = { version: 1, bindings: own }
  const effective = resolve(overrides.bindings)
  for (const id of CAM_SHORTCUT_IDS) {
    const chord = effective[id]
    if (chord !== null && findCamShortcutConflict(effective, id, chord) !== null) return null
  }
  return overrides
}

/** The CAM map in force: the stored keys, or every default when they are absent or malformed. */
export function effectiveCamBindings(raw: unknown): EffectiveCamBindings {
  const overrides = readCommandShortcutOverrides(raw)
  return resolve(overrides === null ? {} : overrides.bindings)
}

export interface CamShortcutKeyEvent {
  key: string
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  getModifierState?: (name: string) => boolean
}

function hasCommandModifier(e: CamShortcutKeyEvent): boolean {
  return e.ctrlKey || e.metaKey || e.altKey || e.getModifierState?.('AltGraph') === true
}

/** The chord a key press makes, or null when it is not a plain letter (Shift allowed). */
export function chordFromKeyEvent(e: CamShortcutKeyEvent): CamShortcutBinding | null {
  if (hasCommandModifier(e)) return null
  const key = e.key.toLowerCase()
  return e.key.length === 1 && LETTER.test(key) ? { key, shift: e.shiftKey } : null
}

/** Which action a key press means under the map in force. The event's key decides, never its
 *  physical code, so Caps Lock G is still G and a remapped letter follows the keyboard layout. */
export function matchCamShortcut(e: CamShortcutKeyEvent, raw: unknown): CamShortcutId | null {
  const chord = chordFromKeyEvent(e)
  if (chord === null) return null
  const effective = effectiveCamBindings(raw)
  return CAM_SHORTCUT_IDS.find((id) => {
    const own = effective[id]
    return own !== null && sameChord(own, chord)
  }) ?? null
}

/** "G", "Shift+G", or null when the row is unassigned. Letters stay English in every language. */
export function camBindingLabel(binding: CamShortcutBinding | null): string | null {
  if (binding === null) return null
  const letter = binding.key.toUpperCase()
  return binding.shift ? `Shift+${letter}` : letter
}

export type CamShortcutEdit =
  | { ok: true; overrides: CommandShortcutOverrides }
  | { ok: false; conflictWith: CamShortcutId }

/** Change one CAM row in the one map (other commands' keys are kept). `'default'` drops the
 *  override so the row inherits again; null unassigns it. A chord another CAM row already uses
 *  (restoring included) is refused, naming that row. A malformed stored map is replaced by a
 *  fresh one built from the defaults. */
export function editCamShortcut(
  raw: unknown,
  id: CamShortcutId,
  change: CamShortcutBinding | null | 'default',
): CamShortcutEdit {
  const base = readCommandShortcutOverrides(raw)?.bindings ?? {}
  const bindings: CommandShortcutOverrides['bindings'] = { ...base }
  const key = CAM_COMMAND_ID[id]
  if (change === 'default') {
    // The default chord may have been taken by another row since this one was remapped.
    const conflictWith = findCamShortcutConflict(resolve(base), id, DEFAULT_CAM_BINDINGS[id]!)
    if (conflictWith !== null) return { ok: false, conflictWith }
    delete bindings[key]
  } else if (change === null) {
    bindings[key] = null
  } else {
    const conflictWith = findCamShortcutConflict(resolve(base), id, change)
    if (conflictWith !== null) return { ok: false, conflictWith }
    bindings[key] = camBindingLabel(change)
  }
  return { ok: true, overrides: { version: 1, bindings } }
}

/** Every key back to its default (the CAM rows and every other command). */
export function restoreAllCamShortcuts(): CommandShortcutOverrides {
  return { version: 1, bindings: {} }
}

/** The printable plain-text map: one line per action, "Action: key", then the scope line. */
export function camShortcutMapText(
  raw: unknown,
  words: { title: string; scope: string; unassigned: string; actions: Record<CamShortcutId, string> },
): string {
  const effective = effectiveCamBindings(raw)
  const lines = CAM_SHORTCUT_IDS.map((id) => `${words.actions[id]}: ${camBindingLabel(effective[id]) ?? words.unassigned}`)
  return [words.title, words.scope, '', ...lines, ''].join('\n')
}
