// W3-4 (WO-3391): Settings > User data, built from the kit. The inventory, backup, restore and
// recovery steps are the classic panel's own (useUserDataStorage), so they write and refuse the same.
// The actions come first and the stored collections, folded, after them, so a long list never
// pushes Backup and Restore out of sight.
import { useRef, useState } from 'react'
import { Button, PropRow, Section } from '../../components/kit'
import { formatBytes, shortGeneration, useUserDataStorage, type UserDataStoragePanelProps } from '../../components/modals/UserDataStoragePanel'
import { useText } from '../../i18n'
import { activeDataFolder, type ActiveDataFolder } from '../../store/dataFolderBoot'
import { browserFolderOffer, type BrowserFolderOffer } from '../../store/browserDataFolder'

const BUSY = { ready: false, reason: 'ui2-settings-home.wo3304:busyWait' } as const

/**
 * G19 step 5 (ADR-0061): where this window's data lives. One line, two buttons, and the
 * explanation folded away. Change exists only in the desktop app; it saves, copies, checks,
 * and restarts (electron/userDataIpc.cjs).
 */
function DataFolderRow({ where, offer }: { where: ActiveDataFolder | null; offer: BrowserFolderOffer | null }) {
  const s = useText('app-shell-settings-menus')
  const [line, setLine] = useState('')
  const [busy, setBusy] = useState(false)
  const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '').replace(/^Refused: /, '')
  const change = async () => {
    if (where?.change === undefined) return
    setBusy(true)
    setLine(s('UserDataStoragePanel.dataFolderMoving'))
    try {
      const moved = await where.change()
      if (moved === null) setLine('')
      else if (moved.outcome === 'same') setLine(s('UserDataStoragePanel.dataFolderSame'))
      else setLine(s(moved.outcome === 'copied' ? 'UserDataStoragePanel.dataFolderCopied' : 'UserDataStoragePanel.dataFolderExisting', { folder: moved.folder }))
      if (moved === null || moved.outcome === 'same') setBusy(false)
    } catch (error) {
      setLine(s('UserDataStoragePanel.dataFolderFailed', { value: reason(error) }))
      setBusy(false)
    }
  }
  // hosted browser (G19 step 4): pick a folder, or let the browser use the remembered one again
  const pick = async (run: () => Promise<unknown>) => {
    setBusy(true)
    try {
      const outcome = await run()
      if (outcome === 'cancelled' || outcome === false) { setLine(''); setBusy(false) } else setLine(s('UserDataStoragePanel.dataFolderReloading'))
    } catch (error) {
      setLine(s('UserDataStoragePanel.dataFolderFailed', { value: reason(error) }))
      setBusy(false)
    }
  }
  const open = async () => {
    try { await where?.open?.() } catch (error) { setLine(s('UserDataStoragePanel.dataFolderOpenFailed', { value: reason(error) })) }
  }
  const wait = busy ? BUSY : undefined
  return (
    <div className="ui2-settings-datafolder" data-testid="user-data-folder">
      <PropRow label={s('UserDataStoragePanel.dataFolder')}>
        <span className="ui2-settings-lines">
          <span className="ui2-settings-datafolder-path" data-testid="user-data-folder-path">{
            where !== null ? where.folder
              : offer?.waiting !== undefined ? s('UserDataStoragePanel.dataFolderWaiting', { folder: offer.waiting })
                : offer !== null ? s('UserDataStoragePanel.dataFolderNone') : s('UserDataStoragePanel.dataFolderNoBrowser')
          }</span>
          {where?.change || where?.open || offer !== null ? (
            <span className="ui2-settings-inline">
              {offer?.reconnect && where === null ? <Button kind="momentary" emphasis="primary" testId="user-data-folder-reconnect" label={s('UserDataStoragePanel.dataFolderReconnect')} availability={wait} onPress={() => void pick(offer.reconnect!)} /> : null}
              {where?.change ? <Button kind="momentary" testId="user-data-folder-change" label={s('UserDataStoragePanel.dataFolderChange')} availability={wait} onPress={() => void change()} />
                : offer !== null ? <Button kind="momentary" testId="user-data-folder-choose" label={s(where === null ? 'UserDataStoragePanel.dataFolderChoose' : 'UserDataStoragePanel.dataFolderChange')} availability={wait} onPress={() => void pick(offer.choose)} /> : null}
              {where?.open ? <Button kind="momentary" testId="user-data-folder-open" label={s('UserDataStoragePanel.dataFolderOpen')} availability={wait} onPress={() => void open()} /> : null}
            </span>
          ) : null}
        </span>
      </PropRow>
      {where?.paused || line ? (
        <p className="ui2-settings-hint" data-testid="user-data-folder-status" role="status">{line || s('UserDataStoragePanel.dataFolderPaused')}</p>
      ) : null}
      {where === null && offer === null ? null : (
        <Section testId="user-data-folder-about" caption={s('UserDataStoragePanel.dataFolderAbout')} defaultOpen={false}>
          <p className="ui2-settings-hint">{s('UserDataStoragePanel.dataFolderAboutText')}</p>
        </Section>
      )}
    </div>
  )
}

export function UserDataSection(props: UserDataStoragePanelProps & { dataFolder?: ActiveDataFolder | null; folderOffer?: BrowserFolderOffer | null } = {}) {
  const s = useText('app-shell-settings-menus')
  const u = useUserDataStorage(props)
  const file = useRef<HTMLInputElement | null>(null)
  const wait = u.busy ? BUSY : undefined
  const preview = u.restorePreview
  const dataFolder = props.dataFolder === undefined ? activeDataFolder() : props.dataFolder
  const offer = props.folderOffer === undefined ? browserFolderOffer() : props.folderOffer
  return (
    <div className="ui2-settings-userdata" data-testid="user-data-storage-panel" aria-label={s('UserDataStoragePanel.userData')}>
      <DataFolderRow where={dataFolder} offer={offer} />
      <p className="ui2-settings-hint" data-testid="user-data-storage-status" role="status">{u.status}</p>
      <PropRow label={s('UserDataStoragePanel.verifiedBackup')}>
        <span className="ui2-settings-inline">
          <Button kind="momentary" testId="user-data-download" label={s('UserDataStoragePanel.downloadBackup')} availability={wait} onPress={() => void u.exportDownload()} />
        </span>
      </PropRow>
      <PropRow label={s('UserDataStoragePanel.restoreBundle')}>
        <span className="ui2-settings-inline">
          <Button kind="momentary" testId="user-data-inspect" label={s('UserDataStoragePanel.inspectBackup')} availability={wait} onPress={() => file.current?.click()} />
          <input ref={file} data-testid="user-data-import-input" type="file" accept="application/json,.json" disabled={u.busy} onChange={e => void u.importFile(e)} hidden />
        </span>
      </PropRow>
      {preview ? (
        <div className="ui2-settings-userdata-preview" data-testid="user-data-restore-preview">
          <PropRow label={s('UserDataStoragePanel.restorePreview')}>
            <span className="ui2-settings-lines">
              <span>{s('UserDataStoragePanel.bundle', { value: new Date(preview.createdAt).toLocaleString() })}</span>
              <span>{s('UserDataStoragePanel.checksum', { value: preview.checksum.slice(0, 16) })}</span>
              <span>{s('UserDataStoragePanel.collections', { collectionCount: preview.collectionCount })}</span>
              <span>{s('UserDataStoragePanel.recoveryFiles', { recoveryFileCount: preview.recoveryFileCount })}</span>
            </span>
          </PropRow>
          {preview.differences.map(d => (
            <PropRow key={d.id} label={d.label}>
              <span>{d.notInBackup
                ? s('UserDataStoragePanel.notInBackup', { currentCount: d.currentCount })
                : s('UserDataStoragePanel.currentIncoming', { currentCount: d.currentCount, incomingCount: d.incomingCount })}</span>
            </PropRow>
          ))}
          <div className="ui2-settings-inline ui2-settings-indent">
            <Button kind="momentary" emphasis="primary" testId="user-data-confirm-restore" label={s('UserDataStoragePanel.confirmRestore')} availability={wait} onPress={() => void u.confirmRestore()} />
            <Button kind="momentary" testId="user-data-cancel-restore" label={s('UserDataStoragePanel.cancel')} availability={wait} onPress={u.cancelRestore} />
          </div>
        </div>
      ) : null}
      <PropRow label={s('UserDataStoragePanel.lastKnownGoodRecovery')}>
        <span className="ui2-settings-inline">
          <Button kind="momentary" testId="user-data-recover" label={s('UserDataStoragePanel.recoverPreviousGeneration')} availability={wait} onPress={() => void u.recoverPrevious()} />
        </span>
      </PropRow>
      <div data-testid="user-data-inventory">
        {u.inventory?.collections.map(c => (
          <Section
            key={c.id}
            testId={`user-data-row-${c.id}`}
            caption={c.label}
            summary={`${s('UserDataStoragePanel.items', { count: c.itemCount })}${c.health === 'healthy' ? '' : ` | ${c.health}`}`}
            defaultOpen={false}
          >
            <PropRow label={s('UserDataStoragePanel.collectionDetails')}>
              <span className="ui2-settings-lines">
                <span>{s('UserDataStoragePanel.estimatedSize', { value: formatBytes(c.estimatedBytes) })}</span>
                <span>{s('UserDataStoragePanel.lastWriteCurrentBackup', { value: c.lastSuccessfulWrite ?? '-', value2: ' | ', value3: shortGeneration(c.currentGeneration), value4: ' | ', value5: shortGeneration(c.backupGeneration) })}</span>
                {c.note ? <span>{c.note}</span> : null}
              </span>
            </PropRow>
          </Section>
        )) ?? null}
      </div>
    </div>
  )
}
