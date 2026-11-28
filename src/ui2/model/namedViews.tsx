// Design tree (11-01, the pick "Add both"): Named views. Option C (the owner 11-05): they moved from
// the tree into the open part's Properties card (PartCard), one section with Save view. "Save view" keeps the camera as it is
// now under a name; a click on the row puts the camera back there. Each part keeps its own views,
// and they are saved with the project. A row renames (pencil, or double-click) and deletes on hover.
import { useState } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { BrowserRow, TextField } from '../../components/kit'
import { useModelActions } from './modelPort'
import { useOpenPartId } from './openPart'
import { IconButton } from './parts'
import { addNamedView, deleteNamedView, nextViewName, renameNamedView, useNamedViews } from './designDoc'
import type { NamedView } from '../../types/designDoc'
import './docViews.css'

function ViewName({ partId, view, onDone }: { partId: string; view: NamedView; onDone(): void }) {
  const t = useText('ui2-design.docviews')
  const [value, setValue] = useState(view.name)
  const commit = () => {
    const clean = value.trim()
    if (clean !== '' && clean !== view.name) renameNamedView(partId, view.id, clean)
    onDone()
  }
  return (
    <form
      className="ui2-doc-rename"
      onSubmit={e => { e.preventDefault(); commit() }}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onDone() } }}
      onBlur={commit}
      onClick={e => e.stopPropagation()}
    >
      <TextField testId={`model-view-rename-${view.id}`} ariaLabel={t('viewNameField')} value={value} onChange={setValue} />
    </form>
  )
}

/** Save the camera as a new named view of the open part, or null when it can't be saved now. */
export function useSaveView(): (() => void) | null {
  const t = useText('ui2-design.docviews')
  const act = useModelActions()
  const partId = useOpenPartId()
  const views = useNamedViews(partId)
  if (partId === null || act.cameraState === undefined) return null
  return () => {
    const camera = act.cameraState?.()
    if (camera === null || camera === undefined) return
    addNamedView(partId, nextViewName(views, n => t('viewName', { n })), camera)
  }
}

/** The open part's named views, one row each: a click puts the camera back there. */
export function NamedViewRows() {
  const t = useText('ui2-design.docviews')
  const act = useModelActions()
  const partId = useOpenPartId()
  const views = useNamedViews(partId)
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <div role="group" data-testid="model-views">
      {partId !== null && views.map(v => (
        editing === v.id
          ? <div key={v.id} className="ui2-doc-view-edit"><ViewName partId={partId} view={v} onDone={() => setEditing(null)} /></div>
          : (
            <div key={v.id} role="none" data-tooltip={t('goToView', { name: v.name })} onDoubleClick={() => setEditing(v.id)}>
              <BrowserRow
                testId={`model-view-${v.id}`}
                depth={0}
                name={v.name}
                onSelect={act.setCameraState === undefined ? undefined : () => act.setCameraState?.(v.camera)}
                actions={(
                  <>
                    <IconButton label={t('renameView', { name: v.name })} testId={`model-view-edit-${v.id}`} onPress={() => setEditing(v.id)}>
                      <Glyph id="edit" size={14} aria-hidden="true" />
                    </IconButton>
                    <IconButton label={t('deleteView', { name: v.name })} testId={`model-view-delete-${v.id}`} onPress={() => deleteNamedView(partId, v.id)}>
                      <Glyph id="delete" size={14} aria-hidden="true" />
                    </IconButton>
                  </>
                )}
              />
            </div>
          )
      ))}
    </div>
  )
}
