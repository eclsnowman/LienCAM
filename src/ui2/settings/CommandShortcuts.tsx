// WO-3376: Settings > Shortcuts lists every New UI command, grouped by where it runs, with its key
// now. A key box records the next key press; Apply stores it in the one map
// (uiPrefs.commandShortcutOverrides), Clear leaves the command with none, Default puts its own key
// back. A key another command already answers to in the same place is refused and named, never
// taken from it. Jog, deadman and stop are not listed (Control keeps those). Nothing runs while
// Settings is open (the shortcut manager stands down behind a dialog), and Enter and Escape inside
// a key box never close the window.
import { useMemo, useState, type KeyboardEvent } from 'react'
import {
  chordFromEvent, chordToShortcut, defaultShortcut, editCommandShortcut, effectiveShortcut, isMacPlatform, isOverridden, isRemappable,
  shortcutText, type CommandShortcutEdit,
} from '../../commands'
import type { CommandId, CommandPlace, CommandSpec, Shortcut } from '../../commands/types'
import { Button, TextField, WarnSign } from '../../components/kit'
import { useText } from '../../i18n'
import { resolveMessage } from '../../notices'
import { useUiPrefs } from '../../store/uiPrefs'
import { useRegistryVersion, useWorkspaceRegistry } from '../registry'

const PLACES: readonly CommandPlace[] = ['global', 'setup', 'sketch', 'model', 'toolpath', 'simulate', 'control']
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead', 'Process', 'Unidentified'])

type Spec = CommandSpec

/** Undo and Redo answer to Ctrl+Z / Ctrl+Y (Cmd on a Mac) from the shell's own key listener, not the
 *  command map, so their box here is not a setting. QA 11-27: the list said "None" and a new user
 *  thought Undo had no key. */
const FIXED_KEYS: Readonly<Record<string, readonly Shortcut[]>> = {
  'edit.undo': ['Mod+Z'],
  'edit.redo': ['Mod+Y', 'Mod+Shift+Z'],
}

export function CommandShortcuts() {
  const t = useText('ui2-shortcuts.wo3376')
  const registry = useWorkspaceRegistry()
  const version = useRegistryVersion()
  const stored = useUiPrefs(s => s.commandShortcutOverrides)
  const setOverrides = useUiPrefs(s => s.setCommandShortcutOverrides)
  const restoreAll = useUiPrefs(s => s.restoreCamShortcutDefaults)
  const [filter, setFilter] = useState('')
  const [drafts, setDrafts] = useState<Readonly<Record<string, Shortcut>>>({})
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({})
  const isMac = useMemo(() => isMacPlatform(), [])
  // every command the registry holds now, the ones the operator may set
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the registry's version is the change signal
  const specs = useMemo(() => registry.commandRegistry.list().filter(spec => isRemappable(spec.id)), [registry, version])
  const label = (spec: Spec) => resolveMessage(spec.labelKey)
  const keyText = (key: Shortcut | null) => (key === null ? t('none') : shortcutText(key, isMac))

  const forget = (id: CommandId) => {
    setDrafts(d => { const { [id]: _gone, ...rest } = d; return rest })
    setProblems(p => { const { [id]: _gone, ...rest } = p; return rest })
  }
  const settle = (spec: Spec, key: Shortcut | null, edit: CommandShortcutEdit) => {
    if (edit.ok) { setOverrides(edit.overrides); forget(spec.id); return }
    const why = 'conflictWith' in edit
      ? t('conflict', { key: key === null ? '' : shortcutText(key, isMac), command: label(specs.find(s => s.id === edit.conflictWith) ?? { labelKey: edit.conflictWith } as Spec) })
      : edit.problem === 'letterOnly' ? t('letterOnly') : t('shift')
    setProblems(p => ({ ...p, [spec.id]: why }))
  }
  const apply = (spec: Spec) => {
    const draft = drafts[spec.id]
    if (draft === undefined) return
    settle(spec, draft, editCommandShortcut(specs, stored, spec, draft))
  }
  const change = (spec: Spec, to: null | 'default') => {
    setDrafts(d => { const { [spec.id]: _gone, ...rest } = d; return rest })
    const edit = editCommandShortcut(specs, stored, spec, to)
    settle(spec, to === 'default' ? defaultShortcut(spec) : null, edit)
  }
  const onKeyDown = (spec: Spec, event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Tab') return
    event.preventDefault(); event.stopPropagation()
    if (event.key === 'Escape') { forget(spec.id); return }
    if (event.key === 'Enter') { apply(spec); return }
    if (MODIFIER_KEYS.has(event.key)) return
    const key = chordToShortcut(chordFromEvent(event.nativeEvent), isMac)
    setDrafts(d => ({ ...d, [spec.id]: key }))
    setProblems(p => { const { [spec.id]: _gone, ...rest } = p; return rest })
  }

  const needle = filter.trim().toLowerCase()
  const shown = specs.filter(spec => needle === '' || label(spec).toLowerCase().includes(needle)
    || (effectiveShortcut(spec, stored) ?? '').toLowerCase() === needle)

  return (
    <div className="ui2-shortcuts" data-testid="ui2-command-shortcuts">
      <div className="ui2-shortcuts-top">
        <TextField ariaLabel={t('filter')} placeholder={t('filter')} value={filter} onChange={setFilter} testId="ui2-shortcuts-filter" />
        <span className="ui2-shortcuts-count">{t('count', { n: shown.length })}</span>
        <Button kind="momentary" emphasis="secondary" label={t('restoreAll')} testId="ui2-shortcuts-restore-all"
          onPress={() => { restoreAll(); setDrafts({}); setProblems({}) }} />
      </div>
      {PLACES.map(place => {
        const rows = shown.filter(spec => spec.place === place)
        if (rows.length === 0) return null
        return (
          <section key={place} className="ui2-shortcuts-group" data-place={place} data-testid={`ui2-shortcuts-group-${place}`}>
            <h4 className="ui2-shortcuts-caption">{t(`place_${place}`)}</h4>
            {rows.map(spec => {
              const draft = drafts[spec.id]
              const key = draft ?? effectiveShortcut(spec, stored)
              const name = label(spec)
              const fixed = FIXED_KEYS[spec.id]
              if (fixed !== undefined) {
                return (
                  <div key={spec.id} className="ui2-shortcuts-row" data-testid={`ui2-shortcut-row-${spec.id}`}>
                    <span className="ui2-shortcuts-name">{name}</span>
                    <kbd className="ui2-shortcuts-key" data-testid={`ui2-shortcut-key-${spec.id}`} data-fixed="true">
                      {fixed.map(k => shortcutText(k, isMac)).join(' / ')}
                    </kbd>
                  </div>
                )
              }
              return (
                <div key={spec.id} className="ui2-shortcuts-row" data-testid={`ui2-shortcut-row-${spec.id}`} data-changed={isOverridden(spec.id, stored) || undefined}>
                  <span className="ui2-shortcuts-name">{name}</span>
                  {/* the key box records the next key press: a read-only field, not a button (the kit has no
                      key recorder; Space and Enter here are keys to record or apply, never a press) */}
                  <kbd role="textbox" aria-readonly="true" tabIndex={0} className="ui2-shortcuts-key" data-testid={`ui2-shortcut-key-${spec.id}`}
                    data-draft={draft !== undefined || undefined} aria-label={t('keyBox', { command: name })} data-tooltip={t('press')}
                    onKeyDown={e => onKeyDown(spec, e)}>
                    {keyText(key)}
                  </kbd>
                  {draft !== undefined && (
                    <Button kind="momentary" emphasis="primary" form="small" label={t('apply')} testId={`ui2-shortcut-apply-${spec.id}`} onPress={() => apply(spec)} />
                  )}
                  {draft === undefined && key !== null && (
                    <Button kind="momentary" emphasis="ghost" form="small" label={t('clear')} testId={`ui2-shortcut-clear-${spec.id}`} onPress={() => change(spec, null)} />
                  )}
                  {isOverridden(spec.id, stored) && (
                    <Button kind="momentary" emphasis="ghost" form="small" label={t('restore')} testId={`ui2-shortcut-restore-${spec.id}`} onPress={() => change(spec, 'default')} />
                  )}
                  {problems[spec.id] !== undefined && (
                    // P11-14 (owner 11-25): a key clash is a sign on its row, its words on hover
                    <WarnSign className="ui2-shortcuts-problem" testId={`ui2-shortcut-problem-${spec.id}`} text={problems[spec.id] ?? ''} />
                  )}
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
