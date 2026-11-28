// Part configurations: a placed part's card in Setup (approved plan picture 15, right panel). Shape
// comes from the part, so the card first says which configuration this placed copy uses; position,
// turn and Z below belong to this place only. Changing it is one undo step and marks this setup's
// toolpaths outdated (binding rule 5).
import { useMemo } from 'react'
import { Button, PropRow, Section, Select } from '../../../components/kit'
import { useText } from '../../../i18n'
import { useCamStore } from '../../../store'
import type { PartLink } from '../../../types/beds'
import { configurationOfPlace, configurationsOf, instanceKey, placesOf } from './model'
import { configState, useConfigState, writeConfigState } from './state'
import { makeUnique, switchConfiguration } from './actions'

/** What Cancel on the card puts back: the configurations as they were when the card opened on
 *  this place (call revert after the card's own revert), and whether they changed since. */
export function useConfigurationKept(key: string): { revert: () => void; changed: boolean } {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per object, not on every edit
  const at = useMemo(() => configState(), [key])
  // review A-26: the card shows Cancel and OK only once something changed, configurations included
  const changed = useConfigState() !== at
  return { revert: () => writeConfigState(at), changed }
}

/** The Shape section: the configuration this placed copy uses. */
export function LinkConfigurationSection({ setupId, link }: { setupId: string; link: Pick<PartLink, 'id' | 'partId'> }) {
  const c = useText('ui2-design.configs')
  const state = useConfigState()
  const setups = useCamStore(s => s.project.setups)
  // a part used in more than one place can give this place a configuration of its own
  const shared = useCamStore(s => placesOf(s.project, link.partId).length > 1)
  const set = configurationsOf(state, link.partId, c('defaultName'))
  const current = configurationOfPlace(state, set, instanceKey({ setups }, setupId, link.id))
  return (
    <Section caption={c('secShape')} summary={current.name} defaultOpen testId="link-card-shape">
      <PropRow label={c('fieldConfiguration')}>
        <span data-tooltip={c('tipConfiguration')} className="ui2-config-field">
          <Select testId="link-card-configuration" ariaLabel={c('fieldConfiguration')} value={current.id}
            options={set.configurations.map(x => ({ value: x.id, label: `⚙ ${x.name}` }))}
            onChange={id => { switchConfiguration(link.partId, setupId, link.id, id) }} />
        </span>
      </PropRow>
      {shared && (
        <PropRow label="">
          <Button kind="momentary" form="text" testId="link-card-make-unique" label={c('makeUnique')} hint={c('tipMakeUnique')}
            onPress={() => { makeUnique(link.partId, setupId, link.id) }} />
        </PropRow>
      )}
    </Section>
  )
}
