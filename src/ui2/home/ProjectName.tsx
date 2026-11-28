// M3: the project tab's name. A double-click names the project in place: Enter or leaving the field
// saves, Escape keeps the old name (F2 opens it from the keyboard). Its right-click is the project's
// menu (Rename, New bed, Project info, Close), which the Setup tree's root row used to carry.
import { useEffect, useRef, useState } from 'react'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { TextField, Tooltip } from '../../components/kit'
import { useRowMenu } from '../context-menu/useRowMenu'
import { renaming, useRenamingKey } from '../setup/rename'
import { onProjectReload, useProjectAccess } from '../../lib/project/openGuard'
import { reloadProjectFromDisk } from '../../lib/projectOpen/actions'

const PROJECT = { kind: 'project' } as const

/** WO-3371: the desktop's Reload answer (Save found the file changed on disk) reopens it here. */
function useReloadFromDisk(): void {
  useEffect(() => onProjectReload((path) => {
    reloadProjectFromDisk(path).catch((error: unknown) => {
      useCamStore.getState().addConsoleEvent({ source: 'project', severity: 'error', message: String(error) })
    })
  }), [])
}

/** WO-3371: "Read-only" right beside the name when the operator chose Open read-only. */
function ReadOnlyTag() {
  const t = useText('project-open-guard.wo3371')
  const readOnly = useCamStore(s => s.project.id) === useProjectAccess(s => s.readOnlyId)
  if (!readOnly) return null
  return (
    <Tooltip text={t('readOnlyTip')}>
      <span className="ui2-docname-readonly" data-testid="ui2-doc-read-only" tabIndex={0}>{t('readOnly')}</span>
    </Tooltip>
  )
}

export function ProjectName() {
  const t = useText('ui2-settings-home.wo3304')
  const name = useCamStore(s => s.project.name)
  useReloadFromDisk()
  const [draft, setDraft] = useState<string | null>(null)
  const box = useRef<HTMLSpanElement>(null)
  const menu = useRowMenu(PROJECT)
  // the menu's Rename opens the field here
  const asked = useRenamingKey() === 'project'
  useEffect(() => {
    if (!asked) return
    renaming.stop()
    setDraft(useCamStore.getState().project.name)
  }, [asked])
  useEffect(() => {
    if (draft === null) return
    const input = box.current?.querySelector('input')
    input?.focus()
    input?.select()
    // only when the field opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft === null])
  const save = () => {
    const clean = draft?.trim() ?? ''
    if (clean !== '' && clean !== name) useCamStore.getState().updateProjectMeta({ name: clean })
    setDraft(null)
  }
  if (draft !== null) {
    return (
      <span
        ref={box}
        className="ui2-docname-edit"
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); save() }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null) }
        }}
        onBlur={save}
      >
        <TextField testId="ui2-doc-name-edit" ariaLabel={t('projectName')} value={draft} onChange={setDraft} />
      </span>
    )
  }
  return (
    <>
      <Tooltip text={t('renameTab', { name })}>
        <span {...menu} className="ui2-docname-text" aria-label={t('renameTab', { name })} tabIndex={0} data-testid="ui2-doc-name-text" onDoubleClick={() => setDraft(name)} onKeyDown={e => { if (e.key === 'F2') { e.preventDefault(); setDraft(name) } else menu.onKeyDown(e) }}>{name}</span>
      </Tooltip>
      <ReadOnlyTag />
    </>
  )
}
