import { useState, useSyncExternalStore } from 'react'
import { Button, PropRow, Select, TextField, Tooltip, Window } from '../../../components/kit'
import { useText } from '../../../i18n'
import { BUILT_IN_VFD_PROFILES, type VfdProfile } from '../../../lib/machine/vfd/vfdProfiles'
import { customVfdLink, linkFromVfdProfile, readVfdLibrary, resetVfdLibraryProfile, saveVfdLibraryProfile, subscribeVfdLibrary, vfdLibrarySnapshot, vfdSettingsSignature, type UserVfdProfile } from '../../../lib/machine/vfd/vfdLibrary'
import type { MachineSpindleLinkDefinition } from '../../../types'
import type { Availability } from '../../../commands/types'

function useVfdLibrary(): { profiles: readonly VfdProfile[]; error: string | null } {
  useSyncExternalStore(subscribeVfdLibrary, vfdLibrarySnapshot, () => null)
  try { return { profiles: [...BUILT_IN_VFD_PROFILES, ...readVfdLibrary()], error: null } }
  catch (error) { return { profiles: BUILT_IN_VFD_PROFILES, error: error instanceof Error ? error.message : String(error) } }
}

export function VfdLibraryRows({ definition, disabled, onChange, applied, draftError }: {
  definition: MachineSpindleLinkDefinition | null | undefined
  disabled: boolean
  onChange: (definition: MachineSpindleLinkDefinition | null) => void
  applied: boolean
  draftError?: string | null
}) {
  const t = useText('ui2-machine-areas.wo3390')
  const { profiles, error } = useVfdLibrary()
  const availability: Availability | undefined = disabled ? { ready: false, reason: 'ui2-machine-areas.wo3390:applyingVfd' } : undefined
  const [showLibrary, setShowLibrary] = useState(false)
  const [name, setName] = useState('')
  const [managedId, setManagedId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const selected = profiles.find(p => p.id === definition?.libraryProfileId)
  const changed = !!definition && !!definition.libraryProfileSignature && vfdSettingsSignature(definition) !== definition.libraryProfileSignature
  const profileName = definition?.libraryProfileName ?? definition?.name
  const customFrom = changed || (!selected && !!profileName && profileName !== 'Custom VFD')
  const profileValue = selected && !changed ? selected.id : customFrom ? 'custom-from' : ''
  const tip = definition ? JSON.stringify({ id: definition.id, provenance: definition.provenance, schemaVersion: definition.schemaVersion, applied }) : ''
  // The library manages templates; only the Spindle profile select changes this machine.
  const managed = managedId === null ? selected : profiles.find(p => p.id === managedId)
  const managedDefinition = managedId !== null && managed
    ? linkFromVfdProfile(managed, managed.definition.link.transport) : definition
  const managedName = managed?.name ?? profileName
  const libraryAvailability: Availability | undefined = availability ?? (error || (managedId === null && draftError) ? { ready: false, reason: 'ui2-machine-areas.wo3390:vfdLibraryUnavailable' } : undefined)
  const chooseProfile = (id: string) => {
    if (!definition) return
    const profile = profiles.find(p => p.id === id)
    onChange(profile ? linkFromVfdProfile(profile, definition.link.transport, definition.link) : customVfdLink(definition.link.transport, definition.link))
    setName(''); setNotice(null)
  }
  const saveLibrary = (duplicate: boolean) => {
    if (!managedDefinition) return
    try {
      const existing = managed && !BUILT_IN_VFD_PROFILES.some(p => p.id === managed.id)
      const profile = saveVfdLibraryProfile(managedDefinition, name.trim() || t('vfdMyProfile', { name: managedName ?? 'VFD' }),
        !duplicate && existing ? managed.id : undefined)
      setManagedId(profile.id)
      setNotice(t('vfdLibrarySaved')); setName(profile.name)
    } catch (e) { setNotice(e instanceof Error ? e.message : String(e)) }
  }
  return <>
    {definition && <>
      <PropRow label={t('vfdProfile')}>
        <Tooltip text={tip}><Select inputTestId="machine-def-vfd-profile" ariaLabel={t('vfdProfile')} value={profileValue} availability={availability} onChange={chooseProfile}
          options={[
            ...(customFrom ? [{ value: 'custom-from', label: t('vfdCustomFrom', { name: profileName }), disabled: true }] : []),
            { value: '', label: t('vfdCustom') }, ...profiles.map(p => ({ value: p.id, label: p.name })),
          ]} /></Tooltip>
        {(selected?.verifiedOnHardware !== true || changed) && <Tooltip text={t('vfdUntested')}><span aria-label={t('vfdUntested')} data-testid="vfd-profile-untested" tabIndex={0}>ⓘ</span></Tooltip>}
        <Button kind="momentary" testId="vfd-library-toggle" label={t('vfdManageLibrary')} onPress={() => { setManagedId(null); setName(''); setNotice(null); setShowLibrary(true) }} />
      </PropRow>
      {showLibrary && <Window open title={t('vfdLibrary')} testId="vfd-library-window" onClose={() => setShowLibrary(false)} closeLabel={t('vfdCloseLibrary')}
        panels footer={{ cancel: { label: t('vfdCloseLibrary'), onPress: () => setShowLibrary(false) } }}>
        <div data-testid="vfd-library" className="ui2-machine-rows ui2-vfd-library-body">
        <PropRow label={t('vfdLibraryEntries')}><div className="ui2-vfd-library-list" role="group" aria-label={t('vfdLibraryEntries')}>
          {profiles.map(p => <div key={p.id} className="ui2-vfd-library-row" data-selected={p.id === managed?.id}>
            <Button kind="choice" label={p.name} selected={p.id === managed?.id} availability={availability}
              onSelect={() => { setManagedId(p.id); setName(p.name); setNotice(null) }} />
            {BUILT_IN_VFD_PROFILES.some(b => b.id === p.id) && <span className="ui2-vfd-library-tag">{t('vfdBuiltIn')}</span>}
          </div>)}
        </div></PropRow>
        <PropRow label={t('vfdLibraryName')}><TextField ariaLabel={t('vfdLibraryName')} value={name} placeholder={t('vfdMyProfile', { name: managedName ?? 'VFD' })} onChange={setName} /></PropRow>
        <PropRow label={t('vfdLibraryActions')}><span className="ui2-vfd-actions">
          <Button kind="momentary" label={t('vfdDuplicate')} availability={libraryAvailability} onPress={() => saveLibrary(true)} />
          <Button kind="momentary" label={t('vfdSaveLibrary')} availability={libraryAvailability} testId="vfd-save-library" onPress={() => saveLibrary(false)} />
          <Button kind="momentary" label={t('vfdResetDefault')} availability={availability ?? (!managed || !(managed as UserVfdProfile).defaultProfileId ? { ready: false, reason: 'ui2-machine-areas.wo3390:vfdNoDefault' } : undefined)}
            onPress={() => { if (!managed) return; try { resetVfdLibraryProfile(managed.id); setNotice(t('vfdLibraryReset')) } catch (e) { setNotice(String(e)) } }} />
        </span></PropRow>
        {notice && <p role="status">{notice}</p>}
      </div></Window>}
      <PropRow label={t('vfdParameters')}>
        <span className="ui2-vfd-actions" data-testid="vfd-read-write">
          <Button kind="momentary" label={t('vfdRead')} onPress={() => {}} availability={{ ready: false, reason: 'ui2-machine-areas.wo3390:vfdNeedsBridge' }} />
          <Button kind="momentary" label={t('vfdSend')} onPress={() => {}} availability={{ ready: false, reason: 'ui2-machine-areas.wo3390:vfdNeedsBridge' }} />
        </span>
      </PropRow>
    </>}
    {error && <p role="status">{error}</p>}
  </>
}
