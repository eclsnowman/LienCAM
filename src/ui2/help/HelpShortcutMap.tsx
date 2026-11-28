import { Button } from '../../components/kit'
import { useCamShortcuts } from '../../components/settings/CamShortcutMap'
import { CAM_SHORTCUT_IDS, camBindingLabel, camShortcutMapText } from '../../lib/shortcuts/camShortcutRegistry'

/** The same live bindings and printable text as Settings, presented with Help's kit controls. */
export function HelpShortcutMap() {
  const { t, raw, effective, actionName } = useCamShortcuts()
  const download = () => {
    const text = camShortcutMapText(raw, {
      title: t('mapTitle'), scope: t('mapScopeText'), unassigned: t('unassigned'),
      actions: {
        computeOperationToolpath: t('actionSelected'),
        computeAllToolpaths: t('actionAll'),
        'openModal:new-operation': t('actionNewOperation'),
      },
    })
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = t('downloadName')
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  return (
    <section className="ui2-help-shortcuts" data-testid="cam-shortcut-map">
      <h3>{t('mapHeading')}</h3>
      <p>{t('mapScope')}</p>
      <ul>
        {CAM_SHORTCUT_IDS.map(id => (
          <li key={id} data-testid={`cam-shortcut-map-row-${id}`}>
            <span>{actionName(id)}</span>{' '}<kbd>{camBindingLabel(effective[id]) ?? t('unassigned')}</kbd>
          </li>
        ))}
      </ul>
      <Button kind="momentary" form="text" emphasis="secondary" testId="cam-shortcut-map-download" label={t('download')} onPress={download} />
    </section>
  )
}
