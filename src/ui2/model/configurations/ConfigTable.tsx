// Part configurations: the configuration table (approved plan picture 15, "ƒx Plate · Parameters").
// One column per configuration; a row per parameter (its formula, then each configuration's value:
// empty = the formula, yellow = differs from the default) and a row per history step (on or off in
// each configuration; a step that uses a switched-off step is off with it and says which, binding
// rule 1). Only parameters are overridable (rule 6). The column header edits that configuration in
// Design; its menu renames it, makes it the default or deletes it (rule 4: a configuration placed
// parts use is deleted only after the operator agrees to move them to the default).
import { useState } from 'react'
import { Button, TextField, Window } from '../../../components/kit'
import { useText } from '../../../i18n'
import { useCamStore } from '../../../store'
import { paramNodeId } from '../../../doc/params/node-id'
import { useModelSnapshot } from '../modelPort'
import { MenuButton, type MenuItem } from '../parts'
import { useOpenPartId } from '../openPart'
import { configurationsOf, defaultOf, stepStates, type PartPlace } from './model'
import { setEditing, useConfigState, useEditingOf, type PartConfiguration } from './state'
import {
  canDelete, deleteConfiguration, makeDefault, newConfiguration, placesUsing, renameConfiguration, setOverride, setStepOn,
} from './actions'
import { closeConfigTable, useConfigTablePart } from './tableOpen'

type Words = ReturnType<typeof useText<'ui2-design.configs'>>

/** "Setup A, Setup B (flip)" for the delete question. */
function placeList(c: Words, places: readonly PartPlace[]): string {
  return places.map(p => c(p.flip ? 'placeRowFlip' : 'placeRow', { bed: p.bedName, name: p.setupName })).join(', ')
}

/** Delete configuration `x` of `partId`, asking first (and offering to move its places when it has any). */
async function askDelete(c: Words, partId: string, x: PartConfiguration, target: string): Promise<void> {
  const using = placesUsing(partId, x.id)
  const ok = await useCamStore.getState().requestConfirm(using.length > 0
    ? { title: c('deleteUsedTitle', { name: x.name }), body: c('deleteUsedBody', { places: placeList(c, using), target }), confirmLabel: c('moveAndDelete'), cancelLabel: c('cancel'), tone: 'danger' }
    : { title: c('deleteTitle', { name: x.name }), body: c('deleteBody'), confirmLabel: c('delete'), cancelLabel: c('cancel'), tone: 'danger' })
  if (ok) deleteConfiguration(partId, x.id)
}

function ColumnHead({ partId, x, isDefault, editing, target, c }: { partId: string; x: PartConfiguration; isDefault: boolean; editing: boolean; target: string; c: Words }) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft !== null) {
    const commit = () => { renameConfiguration(partId, x.id, draft); setDraft(null) }
    return (
      <span onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } else if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) } }}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) commit() }}>
        <TextField testId={`config-rename-${x.id}`} ariaLabel={c('rename')} value={draft} onChange={setDraft} />
      </span>
    )
  }
  const items: MenuItem[] = [
    { id: 'rename', label: c('rename'), run: () => setDraft(x.name) },
    ...(isDefault ? [] : [{ id: 'default', label: c('makeDefault'), run: () => makeDefault(partId, x.id) }]),
    ...(canDelete(partId) ? [{ id: 'delete', label: c('delete'), run: () => { void askDelete(c, partId, x, target) } }] : []),
  ]
  return (
    <span className="ui2-config-head">
      <Button kind="choice" form="text" testId={`config-col-${x.id}`} selected={editing} label={`⚙ ${x.name}${editing ? ' ✓' : ''}`}
        hint={c('tipEditThis')} onSelect={() => setEditing(partId, x.id)} />
      <MenuButton label={c('tipConfigMenu')} testId={`config-menu-${x.id}`} items={items}
        trigger={(_open, toggle) => (
          <Button kind="momentary" form="icon" icon="down" testId={`config-more-${x.id}`} label={`${x.name}: ${c('tipConfigMenu')}`} hint={c('tipConfigMenu')} onPress={toggle} />
        )} />
    </span>
  )
}

/** A value cell: typed freely, kept (one undo step) on Enter or when the cell loses the focus;
 *  Escape puts the value back. */
function OverrideCell(p: { testId: string; ariaLabel: string; value: string; placeholder: string; onCommit(value: string): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft.trim() !== p.value) p.onCommit(draft.trim())
    setDraft(null)
  }
  return (
    <span className="ui2-config-cell"
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } else if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) } }}
      onBlur={commit}>
      <TextField testId={p.testId} ariaLabel={p.ariaLabel} value={draft ?? p.value} placeholder={p.placeholder} mono onChange={setDraft} />
    </span>
  )
}

/** The table of `partId` (the open part; its parameters and steps come from the model view). */
export function ConfigTable({ partId }: { partId: string }) {
  const c = useText('ui2-design.configs')
  const state = useConfigState()
  const editingId = useEditingOf(partId)
  const snap = useModelSnapshot()
  const set = configurationsOf(state, partId, c('defaultName'))
  const def = defaultOf(set)
  const editing = set.configurations.find(x => x.id === editingId) ?? def
  const steps = snap.features.filter(f => !f.genesis)
  const states = new Map(set.configurations.map(x => [x.id, stepStates(steps, x)]))
  const base = (expression: string | undefined, value: number | undefined) => expression ?? (value === undefined ? '' : String(value))
  return (
    <div className="ui2-config-table-wrap" data-testid="config-table">
      <p className="ui2-config-preview">{c('preview')}</p>
      <table className="ui2-config-table">
        <thead>
          <tr>
            <th scope="col">{c('colName')}</th>
            <th scope="col">{c('colFormula')}</th>
            {set.configurations.map(x => (
              <th scope="col" key={x.id}>
                <ColumnHead partId={partId} x={x} isDefault={x.id === set.defaultConfigurationId} editing={x.id === editing.id} target={def.id === x.id ? (set.configurations.find(o => o.id !== x.id)?.name ?? '') : def.name} c={c} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snap.parameters.length === 0 && (
            <tr><td colSpan={2 + set.configurations.length} className="ui2-config-empty">{c('noParameters')}</td></tr>
          )}
          {snap.parameters.map(p => {
            const formula = base(p.expression, p.value)
            // overrides are keyed by the parameter's id (its dag node id), as the part definition keys them
            const pid = paramNodeId(p.name)
            const ofDefault = def.valueOverrides[pid] ?? formula
            return (
              <tr key={p.name} data-testid={`config-param-${p.name}`}>
                <th scope="row">{p.name}</th>
                <td className="ui2-config-formula">{formula}</td>
                {set.configurations.map(x => {
                  const own = x.valueOverrides[pid]
                  const differs = x.id !== def.id && (own ?? formula) !== ofDefault
                  return (
                    <td key={x.id} data-differs={differs || undefined} data-tooltip={differs ? c('tipDiffers') : undefined}>
                      <OverrideCell testId={`config-value-${p.name}-${x.id}`} ariaLabel={c('tipValue', { parameter: p.name, config: x.name })}
                        value={own ?? ''} placeholder={formula} onCommit={v => setOverride(partId, x.id, pid, v === '' ? null : v)} />
                    </td>
                  )
                })}
              </tr>
            )
          })}
          <tr className="ui2-config-caption"><th colSpan={2 + set.configurations.length} scope="rowgroup">{c('stepsCaption')}</th></tr>
          {steps.length === 0 && (
            <tr><td colSpan={2 + set.configurations.length} className="ui2-config-empty">{c('noSteps')}</td></tr>
          )}
          {steps.map(step => (
            <tr key={step.id} data-testid={`config-step-${step.id}`}>
              <th scope="row">{step.name}</th>
              <td className="ui2-config-formula" />
              {set.configurations.map(x => {
                const st = states.get(x.id)?.get(step.id) ?? { on: true as const }
                const because = !st.on ? st.because : undefined
                const differs = x.id !== def.id && st.on !== (states.get(def.id)?.get(step.id)?.on ?? true)
                return (
                  <td key={x.id} data-differs={differs || undefined}>
                    <Button kind="latched" form="text" testId={`config-stepbtn-${step.id}-${x.id}`} on={st.on}
                      label={st.on ? c('stepOn') : because !== undefined ? c('stepOffWith', { name: because.name }) : c('stepOff')}
                      hint={c('tipStep', { step: step.name, config: x.name })}
                      availability={because === undefined ? undefined : { ready: false, reason: 'ui2-design.configs:tipStepOffWith', params: { name: because.name, config: x.name } }}
                      onToggle={on => setStepOn(partId, x.id, step.id, on)} />
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <Button kind="momentary" form="text" icon="plus" testId="config-add" label={c('addConfiguration')} hint={c('tipAddConfiguration')} onPress={() => { newConfiguration(partId) }} />
    </div>
  )
}

/** The window the part bar's "Configuration table..." opens, while that part is open in Design. */
export function ConfigTableWindow() {
  const c = useText('ui2-design.configs')
  const partId = useConfigTablePart()
  const openId = useOpenPartId()
  const name = useCamStore(s => {
    if (partId === null) return ''
    return s.project.modelItems?.find(m => m.id === partId)?.name ?? s.project.geometry.find(g => g.id === partId)?.name ?? ''
  })
  const open = partId !== null && partId === openId
  return (
    <Window open={open} title={c('tableTitle', { name })} onClose={closeConfigTable} closeLabel={c('close')} testId="config-table-window"
      footer={{ primary: { label: c('close'), onPress: closeConfigTable } }}>
      {open && <ConfigTable partId={partId} />}
    </Window>
  )
}
