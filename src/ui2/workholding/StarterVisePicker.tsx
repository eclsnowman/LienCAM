import { useEffect, useState, useSyncExternalStore } from 'react'
import { useText } from '../../i18n'
import { openHelpTopic } from '../../help/helpOpen'
import { Button, MenuRow } from '../../components/kit'
import { RibbonDropPanel } from '../ribbon-menu/RibbonDropMenu'
import { STARTER_VISES, placeStarterVise, starterVisePicker, type StarterVise } from './starterVises'
import './starterVises.css'

export function StarterVisePicker() {
  const anchor = useSyncExternalStore(starterVisePicker.subscribe, starterVisePicker.snapshot)
  const t = useText('ui2-setup.m3b8')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (anchor !== null) document.querySelector<HTMLButtonElement>('[data-testid="starter-vises"] [role="menuitem"]')?.focus()
  }, [anchor])
  if (anchor === null) return null
  const place = async (vise: StarterVise) => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      if (await placeStarterVise(vise)) starterVisePicker.close()
      else setFailed(true)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return (
    <RibbonDropPanel anchor={anchor} label={t('starterVises')} testId="starter-vises" role="menu" onClose={starterVisePicker.close} className="starter-vises">
      {STARTER_VISES.map(vise => (
        <MenuRow key={vise.id} disabled={busy} testId={`starter-${vise.id}`}
          hint={t('starterViseHint')} onPress={() => { void place(vise) }}>
          <img src={vise.picture} alt="" width="96" height="56" />
          <span>{t(`starterNames.${vise.id}`)}</span>
        </MenuRow>
      ))}
      {failed && <p role="status">{t('starterViseFailed')}</p>}
      <div className="starter-vises-help"><Button kind="momentary" label={t('starterViseHelp')} onPress={() => { starterVisePicker.close(); openHelpTopic('workholding') }} /></div>
    </RibbonDropPanel>
  )
}
