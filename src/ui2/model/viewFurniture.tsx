// M3-B6: the Model view's furniture, the same pieces the other workspaces' views carry: the kit View
// cube in the lower left, the view toolbar at the bottom centre and the Show card in the lower right
// (one place for view options: no Display menu; M3-B2: the shell's one Show card, Look included). They act on the Model runtime through the Model
// port (camera, view style, body and feature visibility); the origin planes' visibility is the
// runtime's own preference.
import { useCallback, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { ViewCube, type ViewCubePose, type ViewPreset, type ViewStyle } from '../../components/kit'
import { useUiPrefs } from '../../store/uiPrefs'
import { usePickHiddenEdges } from '../../store/pickHiddenEdges'
import { useCamStore } from '../../store'
import type { ShadingMode } from '../../types'
import { WorkspaceShowCard } from '../shell/ShowCardHost'
import { toggleShowCard } from '../shell/showCardOpen'
import { ToolButton } from '../view/ViewToolbar'
import { modelPort, useModelActions, useModelSnapshot } from './modelPort'
import { showGroups, type ShowGroup } from './viewShow'
import '../view/view.css'

const VIEW_LABEL = {
  top: 'viewTop', bottom: 'viewBottom', front: 'viewFront', back: 'viewBack', left: 'viewLeft', right: 'viewRight', iso: 'viewIso',
} as const satisfies Record<ViewPreset, string>

const STYLE_TO_MODE: Partial<Record<ViewStyle, ShadingMode>> = { shaded: 'shaded-no-edges', 'shaded-edges': 'shaded-edges', wireframe: 'unshaded', 'hidden-edges': 'translucent' }
/** The looks the Model runtime draws: all four, Translucent its translucent mode (the old Display menu's). */
const MODEL_LOOKS = Object.keys(STYLE_TO_MODE) as ViewStyle[]

function styleOf(mode: ShadingMode | undefined): ViewStyle {
  return mode === 'shaded-no-edges' ? 'shaded' : mode === 'unshaded' ? 'wireframe' : mode === 'translucent' ? 'hidden-edges' : 'shaded-edges'
}

/** The cube mirrors the Model camera: one frame loop, only while the cube is mounted. */
const MODEL_CAMERA_POSE: ViewCubePose = {
  get: () => modelPort().actions.cameraQuaternion?.() ?? null,
  subscribe(notify) {
    let last = ''
    let frame = 0
    const tick = () => {
      const key = (modelPort().actions.cameraQuaternion?.() ?? []).join(',')
      if (key !== last) { last = key; notify() }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  },
}

export function ModelViewCube() {
  const t = useText('ui2-shell.wo3285')
  const actions = useModelActions()
  const faceLabels = Object.fromEntries((Object.keys(VIEW_LABEL) as ViewPreset[]).map(v => [v, t(VIEW_LABEL[v])])) as Record<ViewPreset, string>
  const floorOn = useCamStore(s => s.viewer.showGrid)
  return (
    <ViewCube
      testId="ui2-model-viewcube"
      faceLabels={faceLabels}
      pose={MODEL_CAMERA_POSE}
      onView={view => actions.setCameraView?.(view)}
      floorGrid={{ on: floorOn, menuOnly: true, toggle: () => useCamStore.getState().toggleViewerFlag('showGrid') }}
    />
  )
}

function useShowGroups(): readonly ShowGroup[] {
  const snap = useModelSnapshot()
  const hiddenGenesis = useUiPrefs(s => s.workbenchHiddenGenesisIds)
  return useMemo(() => showGroups(snap, hiddenGenesis), [snap, hiddenGenesis])
}

/** The Show card of the Model view: the one Show card of every workspace (M3-B2), with the Model
 *  runtime's looks and the rows the registry holds for Model. It draws again when the model or the
 *  origin planes change, so the rows read their lamps again. */
export function ModelShowCard() {
  const snap = useModelSnapshot()
  const actions = useModelActions()
  useShowGroups()
  return (
    <WorkspaceShowCard
      workspace="model"
      testId="ui2-model-showcard"
      look={{ value: styleOf(snap.display?.mode), options: MODEL_LOOKS, onChange: style => { const mode = STYLE_TO_MODE[style]; if (mode) actions.setDisplay?.({ mode }) } }}
    />
  )
}

/** The bottom-centre view group: camera controls, the floor grid and the Show card. */
export function ModelViewToolbar() {
  const t = useText('ui2-simulate-view.wo3297')
  const viewText = useText('ui2-actions.wo3280')
  const floorOn = useCamStore(s => s.viewer.showGrid)
  const actions = useModelActions()
  const hiddenEdgesOn = usePickHiddenEdges(s => s.on)
  const [holder, setHolder] = useState<Element | null>(null)
  const findHolder = useCallback((el: HTMLSpanElement | null) => setHolder(el?.closest('.ui2-overlays') ?? null), [])
  const bar = (
    <div className="ui2-vtool" role="toolbar" aria-label={t('tbAria')} data-testid="ui2-model-viewtoolbar">
      <ToolButton id="model-fit" label={t('tbFit')} onPress={() => actions.fitView?.()}><Glyph id="fit" size={14} /></ToolButton>
      <ToolButton id="model-iso" label={t('tbIso')} onPress={() => actions.setCameraView?.('iso')}><Glyph id="view-iso" size={14} /></ToolButton>
      <ToolButton id="model-floor" label={viewText('floorGrid')} on={floorOn} onPress={() => useCamStore.getState().toggleViewerFlag('showGrid')}><Glyph id="grid" size={14} /></ToolButton>
      <ToolButton id="model-hidden-edges" label={t('tbHiddenEdges')} on={hiddenEdgesOn} onPress={() => usePickHiddenEdges.getState().toggle()}><Glyph id="edge-hidden" size={14} /></ToolButton>
      <ToolButton id="model-look" label={t('tbLook')} onPress={toggleShowCard}><Glyph id="cube" size={14} /></ToolButton>
    </div>
  )
  // drawn across the whole view, as the other workspaces' toolbar is: into this view's overlay layer
  return (
    <>
      <span hidden ref={findHolder} />
      {holder !== null && createPortal(bar, holder)}
    </>
  )
}
