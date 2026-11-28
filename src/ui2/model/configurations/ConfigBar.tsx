// Part configurations: the part bar's two parts (approved plan picture 15).
// - The configuration switch "⚙ 12 mm ▾": the configuration Design is editing. Its menu lists every
//   configuration (✓ the one being edited, "default · 2 places" at the right), then New
//   configuration and Configuration table... A step edit changes every configuration; a value edit
//   changes only the ticked one.
// - "Used in 3 places ▾": every place the part is used, then Save as new part (a plain copy to edit
//   on its own; there is no linked fork to merge back).
import { useMemo } from 'react'
import { Button } from '../../../components/kit'
import { useText } from '../../../i18n'
import { useCamStore } from '../../../store'
import { MenuButton, type MenuItem } from '../parts'
import { canCopyToEdit, copyToEdit } from '../copyPart'
import type { PartRef } from '../../context-menu/editPart'
import { configurationsOf, defaultOf, placeCounts, placesOf, type PartPlace } from './model'
import { useConfigState, useEditingOf, setEditing } from './state'
import { newConfiguration } from './actions'
import { openConfigTable } from './tableOpen'

/** Every place `partId` is used, kept while the project's setups and parts stay the same. */
export function usePlaces(partId: string | null): readonly PartPlace[] {
  const setups = useCamStore(s => s.project.setups)
  const geometry = useCamStore(s => s.project.geometry)
  const workholding = useCamStore(s => s.project.workholding)
  const stocks = useCamStore(s => s.project.stocks)
  const beds = useCamStore(s => s.project.beds)
  return useMemo(() => (partId === null ? [] : placesOf({ setups, geometry, workholding, stocks, beds }, partId)), [partId, setups, geometry, workholding, stocks, beds])
}

/** The configuration switch of the open part. */
export function ConfigSwitch({ partId }: { partId: string }) {
  const c = useText('ui2-design.configs')
  const state = useConfigState()
  const editingId = useEditingOf(partId)
  const places = usePlaces(partId)
  const set = configurationsOf(state, partId, c('defaultName'))
  const editing = set.configurations.find(x => x.id === editingId) ?? defaultOf(set)
  const counts = placeCounts(state, set, places)
  const countWord = (n: number) => (n === 1 ? c('placesOne') : c('placesN', { n }))
  const items: MenuItem[] = [
    ...set.configurations.map((x): MenuItem => ({
      id: `config-${x.id}`,
      label: x.name,
      current: x.id === editing.id,
      meta: [...(x.id === set.defaultConfigurationId ? [c('defaultTag')] : []), countWord(counts.get(x.id) ?? 0)].join(' · '),
      run: () => setEditing(partId, x.id),
    })),
    { id: 'new', label: `+ ${c('newConfiguration')}`, divider: true, tip: c('tipAddConfiguration'), run: () => { newConfiguration(partId) } },
    { id: 'table', label: c('table'), run: () => openConfigTable(partId) },
  ]
  return (
    <MenuButton
      label={c('menuCaption')}
      caption={c('menuCaption')}
      testId="design-config"
      items={items}
      trigger={(_open, toggle) => (
        <span className="ui2-design-config">
          <Button kind="momentary" form="text" icon="settings" testId="design-config-switch" label={`${editing.name} ▾`} hint={c('tipSwitch')} onPress={toggle} />
        </span>
      )}
    />
  )
}

/** "Used in N places ▾" with the places, then Save as new part. */
export function PlacesMenu({ partId, copyRef }: { partId: string; copyRef: PartRef | null }) {
  const c = useText('ui2-design.configs')
  const places = usePlaces(partId)
  if (places.length === 0) return null
  const n = places.length
  const items: MenuItem[] = [
    ...places.map((p): MenuItem => ({
      id: `place-${p.setupId}-${p.linkId}`,
      label: c(p.flip ? 'placeRowFlip' : 'placeRow', { bed: p.bedName, name: p.setupName }),
      // a place is read here; its configuration is picked on the placed part's card in Setup
      run: () => {},
    })),
    ...(copyRef !== null && canCopyToEdit(copyRef)
      ? [{ id: 'save-as-new', label: c('saveAsNew'), tip: c('tipSaveAsNew'), divider: true, run: () => { void copyToEdit(copyRef) } }]
      : []),
  ]
  return (
    <MenuButton
      label={c('tipPlaces')}
      caption={c('placesCaption', { n })}
      testId="design-places"
      items={items}
      trigger={(_open, toggle) => (
        <span className="ui2-design-places" data-shared={n > 1 || undefined}>
          <Button kind="momentary" form="text" testId="design-places-chip" label={`${n === 1 ? c('usedInOne') : c('usedInN', { n })} ▾`} hint={c('tipPlaces')} onPress={toggle} />
        </span>
      )}
    />
  )
}
