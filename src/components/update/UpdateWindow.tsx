import { units } from '../../lib/units'
import { useWindowEscape } from '../machine/gamepadArt/useWindowEscape'
import styles from '../machine/gamepadArt/windowStyles.module.css'
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useText } from '../../i18n'
import { formatMegabytes, installRestarts } from '../../lib/update/desktopUpdate'
import {
  closeUpdateWindow, downloadPercent, installUpdate, listenUpdateProgress, remindMeLater, skipThisVersion,
  startDownload, startUpdateOffer, type DownloadProgress,
} from '../../lib/update/updateOffer'
import { useUpdateOffer } from './useUpdateOffer'

// WO-3365 O3 (design A): the ONE update window, opened only by the title-bar pill.
// Version, "you have Y", what's new, the size, real progress (O5), the restart text
// (O9) and Skip this version / Remind me later / Install and restart (O4, O6).
// It does not block the app: no backdrop, the operator keeps working, and closing it
// keeps the download going.

type Notice = { severity: 'info' | 'error'; source: 'app'; message: string }

const panel: CSSProperties = {
  position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', zIndex: 950,
  width: 'max-content', maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 96px)', display: 'flex', flexDirection: 'column',
  background: 'var(--surface-1)', color: 'var(--text-primary)', border: '1px solid var(--border-strong)', borderRadius: 8,
  boxShadow: '0 12px 40px rgba(0, 0, 0, 0.45)', fontSize: 'var(--font-size-sm)',
}
const section: CSSProperties = { padding: '14px 20px', borderTop: '1px solid var(--border-subtle)' }
const muted: CSSProperties = { color: 'var(--text-secondary)' }

/** Release notes as plain text: "- " / "* " lines become a list, "#" lines a heading. Never HTML. */
function Notes({ notes }: { notes: string }) {
  const blocks: ReactNode[] = []
  let items: string[] = []
  const flush = () => {
    if (items.length) blocks.push(<ul key={`l${blocks.length}`} className={styles.notesList}>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>)
    items = []
  }
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) { flush(); continue }
    const bullet = /^[-*]\s+(.*)$/.exec(line)
    if (bullet) { items.push(bullet[1]); continue }
    flush()
    const heading = /^#+\s*(.*)$/.exec(line)
    blocks.push(heading
      ? <div key={`h${blocks.length}`} className={styles.notesHeading}>{heading[1]}</div>
      : <div key={`p${blocks.length}`}>{line}</div>)
  }
  flush()
  return <>{blocks}</>
}

function megabytes(bytes: number): string {
  return units.format('none', bytes / (1024 * 1024), { precision: 0, withUnit: false })
}

function Bar({ percent }: { percent: number | null }) {
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}
      data-testid="update-progress-bar"
     className={styles.progressTrack}>
      <div style={{ height: '100%', width: `${percent ?? 0}%`, background: 'var(--accent)', transition: 'width 0.3s linear' }} />
    </div>
  )
}

function Progress({ version, progress }: { version: string; progress: DownloadProgress }) {
  const t = useText('desktop-update.wo3267')
  const percent = downloadPercent(progress)
  const facts = [
    percent === null ? null : `${percent}%`,
    progress.rate === null ? null : t('speed', { speed: units.format('none', progress.rate / (1024 * 1024), { precision: 1, withUnit: false }) }),
    progress.secondsLeft === null ? null
      : progress.secondsLeft > 90 ? t('timeLeftMinutes', { minutes: Math.round(progress.secondsLeft / 60) })
        : t('timeLeft', { seconds: progress.secondsLeft }),
  ].filter(Boolean).join(' · ')
  return (
    <div data-testid="update-progress">
      <div>
        {progress.total
          ? t('downloadingOf', { received: megabytes(progress.received), total: megabytes(progress.total), version })
          : t('downloading', { version })}
      </div>
      <Bar percent={percent} />
      <div style={muted}>{facts ? `${facts}. ` : ''}{t('keepWorking')}</div>
    </div>
  )
}

export function UpdateWindow({ emit }: { emit: (notice: Notice) => void }) {
  const t = useText('desktop-update.wo3267')
  const offer = useUpdateOffer()
  useEffect(() => { startUpdateOffer(emit) }, [emit])
  useEffect(() => { listenUpdateProgress() }, [])
  const frame = useRef<HTMLDivElement>(null)
  const onKeyDownCapture = useWindowEscape(offer.windowOpen, 'desktop-update', closeUpdateWindow, frame)

  const release = offer.release
  if (!offer.windowOpen || !release) return null
  const phase = offer.phase
  const kind = phase.name === 'ready' ? phase.kind : release.kind
  const restarts = installRestarts(kind)
  const installing = phase.name === 'installing'

  return (
    <div ref={frame} tabIndex={-1} onKeyDownCapture={onKeyDownCapture} role="dialog" aria-modal="false" aria-labelledby="update-window-title" data-testid="update-window" data-phase={phase.name} style={panel}>
      <div className={styles.updateHeader}>
        <h2 id="update-window-title" className={styles.updateTitle}>{t('windowTitle', { version: release.version })}</h2>
        <span style={muted}>{t('youHave', { currentVersion: release.currentVersion })}</span>
        <button className={`tb-btn ${styles.updateClose}`} onClick={closeUpdateWindow}
          aria-label={t('close')} data-tooltip={t('close')}>
          <X size={14} />
        </button>
      </div>

      <div style={{ ...section, overflowY: 'auto', minHeight: 0 }} data-testid="update-notes">
        <div className={styles.notesTitle}>
          {t('whatsNew')}{release.size ? <span style={{ ...muted, fontWeight: 400 }}> {t('downloadSize', { size: formatMegabytes(release.size) })}</span> : null}
        </div>
        {release.notes?.trim() ? <Notes notes={release.notes} /> : <div style={muted}>{t('noNotes')}</div>}
      </div>

      <div style={section} aria-live="polite">
        {phase.name === 'available' && <div style={muted}>{t('downloadStarts')}</div>}
        {phase.name === 'downloading' && <Progress version={release.version} progress={phase.progress} />}
        {phase.name === 'ready' && (<><div>{t('downloaded', { version: release.version })}</div><Bar percent={100} /></>)}
        {phase.name === 'installing' && (<><div>{phase.message}</div><Bar percent={100} /></>)}
        {(phase.name === 'shown' || phase.name === 'failed') && <div data-testid="update-message">{phase.message}</div>}
        {offer.note && <div data-testid="update-note" className={styles.updateError}>{offer.note}</div>}
        <div data-testid="update-restart-text" style={{ ...muted, marginTop: 10 }}>
          {restarts ? t('restartText') : t('showFileExplanation')}
        </div>
      </div>

      <div style={{ ...section, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="modal-btn modal-btn-ghost" onClick={skipThisVersion} disabled={installing}>{t('skipVersion')}</button>
        <button className="modal-btn modal-btn-ghost" onClick={() => remindMeLater()} disabled={installing}>{t('remindLater')}</button>
        {phase.name === 'failed' && phase.retry
          ? <button className="modal-btn modal-btn-primary" onClick={() => void startDownload()}>{t('downloadAgain')}</button>
          : (
            <button className="modal-btn modal-btn-primary" data-testid="update-install" disabled={phase.name !== 'ready'} onClick={() => void installUpdate()}>
              {restarts
                ? (phase.name === 'ready' || installing ? t('installAndRestart') : t('installWhenDownloaded'))
                : t('showFile')}
            </button>
          )}
      </div>
    </div>
  )
}
