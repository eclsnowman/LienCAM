import { textFor } from '../../i18n'
import { PERSISTED_USER_DATA_REGISTRY, readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import { compareVersions, RELEASE_CHECK_DELAY_MS } from './releaseCheck'
import {
  claimLaunchUpdateCheck, desktopUpdateHost, installRestarts, offersDownload, startUpdateRecheck,
  type DesktopUpdateHost, type UpdateCheck, type UpdateDownload, type UpdateInstall, type UpdateKind, type UpdateProgress,
} from './desktopUpdate'

// WO-3365 (operator's pick, design A, 11-03): the ONE update offer. Nothing pops up by
// itself (O1): a newer release lights the title-bar pill, the pill opens the update
// window, and the window carries Skip this version / Remind me later / Install and
// restart (O3, O4). The download starts when the operator opens the window and keeps
// going when he closes it; the pill then shows the percent (O5). Install is enabled
// only after the SHA-256 match (O6). Offline stays silent (WO-2720).
//
// This is the exported offer store (decision c): the pill, the window and any later
// surface (the new UI's Help-menu dot) read it with getUpdateOffer() / subscribeUpdateOffer()
// (React: src/components/update/useUpdateOffer.ts).

export type Available = Extract<UpdateCheck, { status: 'available' }>

export type DownloadProgress = {
  received: number
  total: number | null
  /** bytes per second over the last few seconds; null until two samples half a second apart */
  rate: number | null
  /** whole seconds; null while the rate or the size is unknown */
  secondsLeft: number | null
}

export type OfferPhase =
  | { name: 'available' }
  | { name: 'downloading'; progress: DownloadProgress }
  | { name: 'ready'; kind: UpdateKind }
  | { name: 'installing'; message: string }
  | { name: 'shown'; message: string }
  | { name: 'failed'; message: string; retry: boolean }

export type UpdateOffer = {
  release: Available | null
  phase: OfferPhase
  /** one refusal line under the progress (a running program, a bridge that would not close) */
  note: string | null
  windowOpen: boolean
  /** Skip this version or Remind me later put this release off; the pill hides */
  putOff: boolean
}

type Notice = { severity: 'info' | 'error'; source: 'app'; message: string }

/** O4: Remind me later = 3 days (the decided number), across restarts. */
export const REMIND_LATER_MS = 3 * 24 * 60 * 60 * 1000
export const SKIP_KEY = PERSISTED_USER_DATA_REGISTRY.updateSkipVersion.key
export const REMIND_KEY = PERSISTED_USER_DATA_REGISTRY.updateRemindLater.key
const RATE_WINDOW_MS = 5000

const text = () => textFor('desktop-update.wo3267')
const initial: UpdateOffer = { release: null, phase: { name: 'available' }, note: null, windowOpen: false, putOff: false }
let state: UpdateOffer = initial
let emitNotice: (notice: Notice) => void = () => {}
let samples: Array<{ at: number; received: number }> = []
/** Bumped by Skip / Remind me later, so an answer for a put-off download changes nothing on screen. */
let downloadToken = 0
const listeners = new Set<() => void>()

function set(next: Partial<UpdateOffer>): void {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

export function getUpdateOffer(): UpdateOffer {
  return state
}

export function subscribeUpdateOffer(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** True while the title-bar pill shows: a release is known and not put off. */
export function pillVisible(offer: UpdateOffer): boolean {
  return offer.release !== null && !offer.putOff
}

/** Whole percent of the download, or null when the size is unknown. */
export function downloadPercent(progress: DownloadProgress): number | null {
  return progress.total ? Math.min(100, Math.floor((progress.received / progress.total) * 100)) : null
}

// ---- persistence (O4) ----

function readJson(): unknown {
  try {
    const raw = readRegisteredLocalData('updateRemindLater')
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

function covers(putOffVersion: string, version: string): boolean {
  const order = compareVersions(version, putOffVersion)
  return order === null ? version === putOffVersion : order <= 0
}

/** True when the operator skipped this version (or a newer one), or asked to be reminded later and the 3 days have not passed. */
export function isPutOff(version: string, now = Date.now()): boolean {
  const skipped = readRegisteredLocalData('updateSkipVersion')
  if (skipped && covers(skipped, version)) return true
  const remind = readJson() as { version?: unknown; until?: unknown } | null
  return !!remind && typeof remind.version === 'string' && typeof remind.until === 'number' &&
    now < remind.until && covers(remind.version, version)
}

// ---- the operator's words ----

/** The pill: opens the window; the first open starts the download (the operator asked to see the update). */
export function openUpdateWindow(): void {
  if (!state.release) return
  set({ windowOpen: true })
  if (state.phase.name === 'available') void startDownload()
}

/** Close (X, Escape): the window goes, a download keeps going, the pill stays. */
export function closeUpdateWindow(): void {
  set({ windowOpen: false })
}

export function skipThisVersion(): void {
  if (!state.release) return
  try { writeRegisteredLocalData('updateSkipVersion', state.release.version) } catch { /* still put off for this run */ }
  putOff()
}

export function remindMeLater(now = Date.now()): void {
  if (!state.release) return
  try { writeRegisteredLocalData('updateRemindLater', JSON.stringify({ version: state.release.version, until: now + REMIND_LATER_MS })) } catch { /* still put off for this run */ }
  putOff()
}

/** The pill and the window go; a later check may offer a newer release (owner ruling 10-17). */
function putOff(): void {
  downloadToken++
  set({ putOff: true, windowOpen: false, phase: { name: 'available' }, note: null })
}

function host(): DesktopUpdateHost | null {
  return desktopUpdateHost()
}

function progressFrom(update: UpdateProgress, now: number): DownloadProgress {
  samples = [...samples.filter((s) => now - s.at <= RATE_WINDOW_MS), { at: now, received: update.received }]
  const first = samples[0]
  const span = now - first.at
  const rate = span >= 500 ? ((update.received - first.received) * 1000) / span : null
  const secondsLeft = rate && rate > 0 && update.total ? Math.max(0, Math.ceil((update.total - update.received) / rate)) : null
  return { received: update.received, total: update.total, rate, secondsLeft }
}

export async function startDownload(): Promise<void> {
  const route = host()
  const release = state.release
  if (!route || !release) return
  samples = []
  const token = ++downloadToken
  set({ phase: { name: 'downloading', progress: { received: 0, total: release.size, rate: null, secondsLeft: null } }, note: null })
  const result = await route.download(release.tag).catch((error: unknown): UpdateDownload => ({
    ok: false, message: text()('downloadFailed', { version: release.version, error: error instanceof Error ? error.message : String(error) }),
  }))
  if (state.release !== release || token !== downloadToken) return
  if (!result.ok) {
    emitNotice({ severity: 'error', source: 'app', message: result.message })
    set({ phase: { name: 'failed', message: result.message, retry: true } })
    return
  }
  emitNotice({ severity: 'info', source: 'app', message: text()('downloadedMatched', { version: result.version }) })
  set({ phase: { name: 'ready', kind: result.kind } })
}

/** O6: only from the ready phase, i.e. after the SHA-256 matched. */
export async function installUpdate(): Promise<void> {
  const route = host()
  const release = state.release
  const phase = state.phase
  if (!route || !release || phase.name !== 'ready') return
  const kind = phase.kind
  // Re-checking a large file takes a moment; leaving 'ready' disables the button (the main process also joins a second call).
  set({ phase: { name: 'installing', message: text()('installChecking', { version: release.version }) }, note: null })
  const result = await route.install().catch((error: unknown): UpdateInstall => ({
    ok: false, message: text()('installFailed', { version: release.version, error: error instanceof Error ? error.message : String(error) }),
  }))
  emitNotice({ severity: result.ok ? 'info' : 'error', source: 'app', message: result.message })
  if (!result.ok && result.downloadAgain) set({ phase: { name: 'failed', message: result.message, retry: true } })
  else if (!result.ok) set({ phase: { name: 'ready', kind }, note: result.message })
  else if (result.restarting) set({ phase: { name: 'installing', message: text()('installingNow', { version: release.version }) } })
  else set({ phase: { name: 'shown', message: result.message } })
}

// ---- the check ----

function offer(result: UpdateCheck): void {
  // Offline or unreadable stays silent, as WO-2720 settled for the launch check.
  if (!offersDownload(result)) return
  // A re-check never interrupts a download, an install or a message on screen.
  if (state.phase.name !== 'available') return
  // A put-off version stays put off; a newer release lights the pill again (owner ruling 10-17).
  set({ release: result, note: null, putOff: isPutOff(result.version) })
}

/** App mount: one check per renderer launch after the launch delay, then the silent re-check. */
export function startUpdateOffer(emit: (notice: Notice) => void): void {
  emitNotice = emit
  const route = host()
  if (!route || !claimLaunchUpdateCheck()) return
  const check = () => { void route.check().then(offer, () => { /* the main process answers every failure itself */ }) }
  setTimeout(() => { check(); startUpdateRecheck(check) }, RELEASE_CHECK_DELAY_MS)
  // Deliberately not cleared: StrictMode remounts the shell and the launch's single check must still run.
}

let progressOff: (() => void) | null = null

/** Progress events from the main process feed the downloading phase (subscribed once per renderer). */
export function listenUpdateProgress(): void {
  const route = host()
  if (!route || progressOff) return
  progressOff = route.onProgress((update) => {
    const phase = state.phase
    if (phase.name !== 'downloading' || state.release?.version !== update.version) return
    set({ phase: { name: 'downloading', progress: progressFrom(update, Date.now()) } })
  })
}

/** True when installing replaces this copy and restarts it. */
export function restartsOnInstall(offer: UpdateOffer): boolean {
  return offer.phase.name === 'ready' ? installRestarts(offer.phase.kind) : offer.release ? installRestarts(offer.release.kind) : false
}

/** Test seam. */
export function resetUpdateOfferForTests(): void {
  state = initial
  samples = []
  emitNotice = () => {}
  progressOff?.()
  progressOff = null
  for (const listener of listeners) listener()
}
