// WO-3301 (UI M2 W2-8): the Drawings section of the Model Browser: the item's drawings, Create drawing from the
// selected body, open, delete with its undo. The list, the create action and the delete are the Drawings section
// of today's Model panel (components/model3d/drawing/DrawingEntry), read through its port. M3-B6: drawn as a Design
// Browser group, as M1 draws Bodies and Sketches.
import { BrowserRow, Button, Tooltip } from '../../components/kit'
import { Group } from '../model/sections'
import { useText } from '../../i18n'
import { useModePortSession } from '../../components/model3d/form/modePort'
import { drawingsModelPort } from '../../components/model3d/drawing/drawingModePort'

/** M3-B6: a group of the Design Browser like Bodies or Sketches (M1 6.7): the group row with its count,
 *  Create drawing as the group row's action, then the drawings, or the empty hint. */
export function DrawingsSection() {
  const t = useText('technical-drawings')
  const model = useModePortSession(drawingsModelPort)
  if (model === null) return null
  const createTip = model.canCreate ? t('entry.createTip') : model.bodyCount > 1 ? t('entry.createPickOne', { count: model.bodyCount }) : t('entry.createNeedsBody')
  const create = (
    <Tooltip text={createTip}>
      <Button
        kind="momentary"
        form="icon"
        icon="plus"
        testId="ui2-drawing-create"
        label={model.creating ? t('entry.creating') : t('entry.create')}
        availability={model.canCreate ? { ready: true } : { ready: false, reason: model.bodyCount > 1 ? 'technical-drawings:entry.createPickOne' : 'technical-drawings:entry.createNeedsBody', params: { count: model.bodyCount } }}
        onPress={model.create}
      />
    </Tooltip>
  )
  return (
    <div className="ui2-drawings" data-testid="ui2-drawings">
      <Group id="drawings" caption={t('entry.section')} count={model.drawings.length} empty={t('entry.empty')} actions={create}>
        <div role="group">
          {model.drawings.map(d => (
            <BrowserRow
              key={d.id}
              depth={1}
              name={d.name}
              icon="drawing"
              meta={d.sourceGone ? t('entry.sourceGone') : undefined}
              status={d.sourceGone ? 'warn' : undefined}
              selected={model.openId === d.id}
              testId={`ui2-drawing-row-${d.id}`}
              onSelect={() => model.open(d.id)}
              actions={
                <Button
                  kind="momentary"
                  form="icon"
                  icon="delete"
                  testId={`ui2-drawing-remove-${d.id}`}
                  label={t('entry.removeTip', { name: d.name })}
                  onPress={() => model.remove(d.id)}
                />
              }
            />
          ))}
        </div>
      </Group>
      {model.notice !== null && <p className="ui2-model-hint" role="status" data-testid="ui2-drawing-notice">{model.notice}</p>}
      {model.removedName !== null && (
        <p className="ui2-model-hint" role="status" data-testid="ui2-drawing-removed">
          {t('entry.removed', { name: model.removedName })}{' '}
          <Button kind="momentary" form="text" testId="ui2-drawing-undo-remove" label={t('entry.undoRemove')} onPress={model.undoRemove} />
        </p>
      )}
    </div>
  )
}
