// WO-3297 (UI M2 W2-4): the view toolbar, bottom centre of the clear view (the picture's row of
// icon buttons). Every button is a thing the viewport already does: fit the camera, the iso view,
// fit to the toolpath. M3 (B2): what is shown is set in one place, the Show card, so the stock,
// grid and model toggles left this bar; the home view, once the cube set one, is here too, and the
// selected part's tools the shipped viewport toolbar drew unstyled over the view.
import { useEffect, useState, type ReactNode } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { useViewportTools } from '../../components/viewport/viewportTools'
import { goHomeView, useHasHomeView } from '../shell/homeView'
import { toggleShowCard } from '../shell/showCardOpen'
import { layFlatSelected } from '../setup/placement'
import './view.css'

type Camera = { fitAll?(): void; fitToolpath?(): boolean; setCameraView?(view: 'iso'): void }
const camera = (): Camera | undefined => Reflect.get(window, '__cncViewport') as Camera | undefined

export function ToolButton({ id, label, on, disabled, onPress, children }: { id: string; label: string; on?: boolean; disabled?: boolean; onPress(): void; children: ReactNode }) {
  return (
    <button type="button" className="ui2-vtool-btn" data-testid={`ui2-vtool-${id}`} aria-label={label} data-tooltip={label}
      {...(on === undefined ? {} : { 'aria-pressed': on })} {...(disabled ? { 'aria-disabled': true } : {})}
      onClick={disabled ? undefined : onPress}>
      {children}
    </button>
  )
}

/** The selected part's tools: move or rotate (the gizmo's mode), drop to the floor, lay on a face,
 *  settle and set the projection plane. Every part gets the same row (a part is a part): on a 2D
 *  part Drop, Lay and Settle lay it flat on the stock (the Setup ribbon's `layFlatSelected`), and
 *  Projection plane, which slices a 3D part into a 2D outline, is shown greyed with the reason.
 *  Shown while a part is selected where it can be moved (Setup and Design); the viewport keeps the
 *  interaction state (viewportTools). */
const FORMATS_2D = new Set(['svg', 'dxf'])

interface PartViewport {
  setTransformMode?(mode: 'translate' | 'rotate'): void
  dropPartToFloor?(id: string): void
  settleToFloor?(id: string): void
}
const viewport = (): PartViewport | undefined => Reflect.get(window, '__cncViewport') as PartViewport | undefined

function PartTools() {
  const w = useText('ui2-setup.wo3294')
  const v = useText('ui2-simulate-view.wo3297')
  const selected = useCamStore(s => s.viewer.selectedGeometryId)
  const mode = useCamStore(s => s.viewer.mode)
  const format = useCamStore(s => s.project.geometry.find(g => g.id === s.viewer.selectedGeometryId)?.format)
  const tools = useViewportTools()
  // the gizmo's mode, kept for the part it was set on: a newly selected part starts in move, as the
  // shipped toolbar did
  const [picked, setPicked] = useState<{ id: string | null; mode: 'translate' | 'rotate' }>({ id: null, mode: 'translate' })
  const transform = picked.id === selected ? picked.mode : 'translate'
  useEffect(() => { viewport()?.setTransformMode?.('translate') }, [selected])
  if (!selected || mode === 'toolpath' || mode === 'simulation') return null
  const turn = (next: 'translate' | 'rotate') => { setPicked({ id: selected, mode: next }); viewport()?.setTransformMode?.(next) }
  const solid = format !== undefined && !FORMATS_2D.has(format)
  const drop = () => { if (solid || !layFlatSelected('stock-bottom')) viewport()?.dropPartToFloor?.(selected) }
  const settle = () => { if (solid || !layFlatSelected('stock-top')) viewport()?.settleToFloor?.(selected) }
  const lay = () => {
    if (!solid && layFlatSelected('stock-top')) return
    if (tools?.interactionMode === 'lay-on-face') tools.exitLayOnFace()
    else tools?.enterLayOnFace()
  }
  return (
    <>
      <span className="ui2-vtool-sep" aria-hidden="true" />
      <ToolButton id="part-move" label={w('actMove')} on={transform === 'translate'} onPress={() => turn('translate')}><Glyph id="drag" size={14} /></ToolButton>
      <ToolButton id="part-rotate" label={w('actRotate')} on={transform === 'rotate'} onPress={() => turn('rotate')}><Glyph id="turn" size={14} /></ToolButton>
      <ToolButton id="part-drop" label={w('actDropToFloor')} onPress={drop}><Glyph id="to-floor" size={14} /></ToolButton>
      <ToolButton id="part-lay" label={w('actLayOnFace')} on={solid ? tools?.interactionMode === 'lay-on-face' : undefined} onPress={lay}><Glyph id="face-down" size={14} /></ToolButton>
      <ToolButton id="part-settle" label={w('actSettle')} onPress={settle}><Glyph id="magnet" size={14} /></ToolButton>
      {tools && (
        <ToolButton id="part-plane" label={solid ? v('tbPlane') : v('tbPlaneFlat')} disabled={!solid} on={solid ? tools.interactionMode === 'project-plane' : undefined}
          onPress={() => (tools.interactionMode === 'project-plane' ? tools.exitProjectPlane() : tools.enterProjectPlane())}><Glyph id="scan-plane" size={14} /></ToolButton>
      )}
    </>
  )
}

export function ViewToolbar() {
  const t = useText('ui2-simulate-view.wo3297')
  const a = useText('ui2-actions.wo3280')
  const hasHome = useHasHomeView()
  // The full view owns the centerline; Show makes room if its corner reaches the toolbar.
  return (
    <div className="ui2-vtool-lane">
      <div className="ui2-vtool" role="toolbar" aria-label={t('tbAria')} data-testid="ui2-viewtoolbar">
        <ToolButton id="fit" label={t('tbFit')} onPress={() => camera()?.fitAll?.()}><Glyph id="fit" size={14} /></ToolButton>
        <ToolButton id="iso" label={t('tbIso')} onPress={() => camera()?.setCameraView?.('iso')}><Glyph id="view-iso" size={14} /></ToolButton>
        <ToolButton id="toolpath" label={t('tbToolpath')} onPress={() => camera()?.fitToolpath?.()}><Glyph id="route" size={14} /></ToolButton>
        {hasHome && <ToolButton id="home" label={a('homeView')} onPress={goHomeView}><Glyph id="home" size={14} /></ToolButton>}
        <ToolButton id="look" label={t('tbLook')} onPress={toggleShowCard}><Glyph id="cube" size={14} /></ToolButton>
        <PartTools />
      </div>
    </div>
  )
}
