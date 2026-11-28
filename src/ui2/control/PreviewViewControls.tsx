// Control preview camera furniture; layer toggles use the shared Show rows.
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { ViewCube, type ViewCubePose, type ViewPreset } from '../../components/kit'
import { useText } from '../../i18n'
import type { CNCViewport } from '../../lib/viewport/CNCViewport'

const FACE_KEY = {
  top: 'viewTop', bottom: 'viewBottom', front: 'viewFront', back: 'viewBack', left: 'viewLeft', right: 'viewRight', iso: 'viewIso',
} as const satisfies Record<ViewPreset, string>

type Pose = ReturnType<CNCViewport['saveCameraState']>

/** The preview's home view, kept for the session like the other workspaces' (homeView.ts). */
let home: Pose | null = null
const homeListeners = new Set<() => void>()
function useHasHome(): boolean {
  return useSyncExternalStore(n => { homeListeners.add(n); return () => { homeListeners.delete(n) } }, () => home !== null)
}

/** The cube mirrors the preview camera: one frame loop, only while the cube is mounted. */
function previewPose(camera: () => CNCViewport | null): ViewCubePose {
  const read = () => {
    const q = camera()?.getCamera?.()?.quaternion
    return q ? [q.x, q.y, q.z, q.w] as const : null
  }
  return {
    get: read,
    subscribe(notify) {
      let last = ''
      let frame = 0
      const tick = () => {
        const q = read()
        const key = q ? q.join(',') : ''
        if (key !== last) { last = key; notify() }
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
      return () => cancelAnimationFrame(frame)
    },
  }
}

export function ControlViewCube({ camera, onOperatorView }: {
  /** The preview's viewport, read when the cube needs it (it is built after the first render). */
  camera(): CNCViewport | null
  /** The operator chose the framing: the preview stops re-fitting on its own (WO-2675). */
  onOperatorView(): void
}) {
  const t = useText('ui2-shell.wo3285')
  const [pose] = useState(() => previewPose(camera))
  const hasHome = useHasHome()
  const faceLabels = Object.fromEntries((Object.keys(FACE_KEY) as ViewPreset[]).map(v => [v, t(FACE_KEY[v])])) as Record<ViewPreset, string>
  const setHome = () => {
    const vp = camera()
    if (!vp?.saveCameraState) return
    home = vp.saveCameraState()
    for (const l of homeListeners) l()
  }
  const goHome = () => {
    const vp = camera()
    if (!vp || home === null) return
    onOperatorView()
    vp.restoreCameraState(home)
  }
  return (
    <div className="ui2-control-preview-cube" data-testid="control-preview-cube-holder">
      <ViewCube
        testId="control-preview-cube"
        faceLabels={faceLabels}
        pose={pose}
        onView={view => { onOperatorView(); camera()?.setCameraView(view) }}
        onSetHome={setHome}
        {...(hasHome ? { onHome: goHome } : {})}
      />
    </div>
  )
}

/** One labeled rail button: its name is its tooltip; "unavailable" keeps the
 *  button hoverable (so its tooltip still shows) and does nothing when pressed. */
function CameraButton({ id, label, on, unavailable = false, onPress, children }: {
  id: string; label: string; on?: boolean; unavailable?: boolean; onPress(): void; children: ReactNode
}) {
  return (
    <button type="button" className="control-preview-view-button" data-testid={`control-preview-${id}`} aria-label={label} data-tooltip={label}
      {...(on === undefined ? {} : { 'aria-pressed': on })}
      {...(unavailable ? { 'aria-disabled': true } : {})}
      onClick={() => { if (!unavailable) onPress() }}>
      {children}
    </button>
  )
}

export function ControlPreviewRail({ follow, onFollow, canFitMachine, onFitMachine, canFitProgram, onFitProgram, onView, remaining, onRemaining }: {
  onView(view: ViewPreset): void
  remaining: boolean
  onRemaining(): void
  follow: boolean
  onFollow(): void
  canFitMachine: boolean
  onFitMachine(): void
  canFitProgram: boolean
  onFitProgram(): void
}) {
  const t = useText('ui2-control-view.m3b13')
  const s = useText('ui2-shell.wo3285')
  const c = useText('control-screens-not-probing')
  return (
    <div className="control-preview-view-rail ui2-control-preview-rail" role="toolbar" aria-label={t('cameraBar')} data-testid="control-preview-rail">
      {(['top', 'front', 'right', 'iso'] as const).map((view, i) => (
        <CameraButton key={view} id={`view-${view}`} label={s(FACE_KEY[view])} onPress={() => onView(view)}>{c((['ProgramPreview.text002', 'ProgramPreview.text004', 'ProgramPreview.text006', 'ProgramPreview.text008'] as const)[i])}</CameraButton>
      ))}
      <span className="control-preview-view-divider" aria-hidden="true" />
      <CameraButton id="tool-follow" label={follow ? t('followOn') : t('followOff')} on={follow} onPress={onFollow}>{c('ProgramPreview.text014')}</CameraButton>
      <CameraButton id="remaining-path" label={c('ProgramPreview.text016')} on={remaining} onPress={onRemaining}>{c(remaining ? 'ProgramPreview.text019' : 'ProgramPreview.text020')}</CameraButton>
      <span className="control-preview-view-divider" aria-hidden="true" />
      <CameraButton id="fit-machine" label={t('fitMachine')} unavailable={!canFitMachine} onPress={onFitMachine}>{c('ProgramPreview.text023')}</CameraButton>
      <CameraButton id="fit-program" label={t('fitProgram')} unavailable={!canFitProgram} onPress={onFitProgram}>{c('ProgramPreview.text026')}</CameraButton>
    </div>
  )
}

export interface ControlLayers {
  readonly stock: boolean
  readonly toolpath: boolean
  /** null when the active program setup has no drawable intended stock. */
  readonly intendedStock: boolean | null
  /** null: the Model row is not offered (the program was not posted from this project). */
  readonly model: boolean | null
  readonly grid: boolean
  onStock(): void
  onToolpath(): void
  onModel(): void
  onGrid(): void
}

export interface ControlLayerRows {
  readonly grid: boolean
  readonly notesControls?: ReactNode
  /** The grid's frame (machine or a work offset), offered while the grid is on. */
  readonly gridPicker: ReactNode
  readonly loadControls?: ReactNode
  readonly programControls?: ReactNode
}

export function ControlLayerRow(p: ControlLayerRows) {
  return (
    <div className={`ui2-control-layer-row${p.loadControls ? ' control-program-source' : ''}`} data-testid="control-layer-row">
      {p.loadControls}
      {p.notesControls}
      {p.grid && <span className="ui2-control-grid-frame">{p.gridPicker}</span>}
      {p.programControls}
    </div>
  )
}
