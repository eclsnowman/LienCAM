// M3-B2: the Model view's fold-out rows of the Show card: the camera's projection (perspective or
// orthographic, the runtime's own preference) and hide and isolate, the shipped Visibility panel's
// three actions on the selection. Each action is drawn only while it can act (rule 11: left out,
// never greyed).
import { useText } from '../../i18n'
import { Button, Segmented } from '../../components/kit'
import { useUiPrefs } from '../../store/uiPrefs'
import { useModelActions, useModelSnapshot } from './modelPort'

export function ProjectionFold() {
  const t = useText('ui2-shell.wo3285')
  const projection = useUiPrefs(s => s.workbenchCameraProjection)
  const set = useUiPrefs(s => s.setWorkbenchCameraProjection)
  return (
    <Segmented testId="show-projection" ariaLabel={t('showProjection')} value={projection}
      options={[{ value: 'perspective', label: t('projPerspective') }, { value: 'orthographic', label: t('projOrthographic') }]}
      onChange={set} />
  )
}

export function HideIsolateFold() {
  const t = useText('ui2-shell.wo3285')
  const v = useModelSnapshot().display?.visibility
  const actions = useModelActions()
  if (!v) return null
  return (
    <>
      {v.faces > 0 && <Button kind="momentary" testId="show-hide-faces" label={t('hideFaces', { count: v.faces })} onPress={() => actions.hideSelectedFaces?.()} />}
      {(v.isolate || v.bodies > 0) && (
        <Button kind="momentary" testId="show-isolate" label={t(v.isolate ? 'endIsolate' : 'isolateSelection')} onPress={() => actions.isolateSelection?.()} />
      )}
      {v.hidden && <Button kind="momentary" testId="show-all-again" label={t('showAllAgain')} onPress={() => actions.showAll?.()} />}
    </>
  )
}
