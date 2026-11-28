// G1 (in-view editing audit, 11-04): the Toolpath view's depth arrow, drawn over the CAM viewport
// for the operation the card shows. It is the Model view's in-view handle (LinearHandle: the kit tab
// grip, the value box beside it, type over the value, Enter sets it, Esc drops it), on this view's
// own host: the CAM viewport's camera stands in for the Model runtime, and the operation's card
// edit stands in for the running tool's field (depthArrowSpec.ts). One zoom divide, in place() (cssZoomOf).
// A drag writes once, on release, so a drag or a typed value is one card edit and one Ctrl+Z.
// G2 and G9 (11-04): the same layer also shows the Stepdown, Drill and Bore's Material start, and
// the Stock to leave on a wall, each its own card row (depthArrowSpec.ts); boxes keep clear of each other.
import { useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react'
import * as THREE from 'three'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { getViewport } from '../../store/slices/setup'
import { editStoredHeightPlan, editStoredOperation, reauthorsOnCard, selectedItem } from '../../store/slices/toolpaths'
import { resolveMessage, type MessageKey } from '../../notices'
import { InViewHostContext, type InViewHost } from '../../components/model3d/inview/host'
import { LinearHandle, type HandleCard, type HandleRuntime } from '../../components/model3d/inview/InViewHandles'
import { useOperationCreateTarget } from '../operation-card/createTarget'
import {
  arrowFoot, currentEnd, currentTop, depthEdits, depthHandle, depthPlanOf, DEPTH_FIELD, finishHandle, finishPlanOf, FINISH_FIELD, START_FIELD, STEPDOWN_FIELD, STOCK_FIELD,
  startEdits, startHandle, startPlanOf, stepdownHandle, stepdownPlanOf, stepFoot, stockHandle, stockPlanOf, wallFoot,
} from './depthArrowSpec'
import type { HandleSpec } from '../../components/model3d/inview/handleSpec'
import type { Operation } from '../../types'
// eslint-disable-next-line liencam-ui/no-engine-import -- beta release lint (launch rehearsal 11-26); tracked for a view-model hook after beta
import { setupNeedsMachiningFrame } from '../../lib/cam/setupMachiningFrame'
import '../../components/model3d/inview/inview.css'

/** The CAM viewport's reference-image host: its canvas and a canvas-relative projection (the
 *  same camera the view draws with). */
interface CamViewport {
  referenceImageHost?(): { canvas: HTMLCanvasElement; runtime: Pick<HandleRuntime, 'projectToCanvas' | 'addObject' | 'removeObject' | 'requestRender'> }
  getCamera?(): THREE.Camera
}
const camViewport = (): CamViewport | null => getViewport() as CamViewport | null

/** Where each operation's arrows stood, so they stay put after an edit clears the old toolpath. */
const footOf = new Map<string, readonly [number, number]>()
const stepOf = new Map<string, readonly [number, number]>()
const wallOf = new Map<string, NonNullable<ReturnType<typeof wallFoot>>>()

/** The CAM viewport as the handle's view: points come back in the layer's screen pixels (the layer
 *  and the canvas need not share a corner), and the pointer's ray is the view camera's. */
function useCamRuntime(layer: RefObject<HTMLDivElement | null>): { runtimeRef: RefObject<HandleRuntime | null>; canvasRef: RefObject<HTMLCanvasElement | null> } {
  return useMemo(() => {
    const raycaster = new THREE.Raycaster()
    const canvasRef: RefObject<HTMLCanvasElement | null> = { get current() { return camViewport()?.referenceImageHost?.().canvas ?? null } }
    const runtime: HandleRuntime = {
      projectToCanvas: (point) => {
        const host = camViewport()?.referenceImageHost?.()
        const own = layer.current
        if (!host || !own) return null
        const p = host.runtime.projectToCanvas(point)
        if (p === null) return null
        const c = host.canvas.getBoundingClientRect()
        const l = own.getBoundingClientRect()
        return { x: p.x + c.left - l.left, y: p.y + c.top - l.top }
      },
      screenToRay: (ndcX, ndcY) => {
        const camera = camViewport()?.getCamera?.()
        if (!camera) return { origin: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: -1 } }
        raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera)
        const { origin, direction } = raycaster.ray
        return { origin: { x: origin.x, y: origin.y, z: origin.z }, direction: { x: direction.x, y: direction.y, z: direction.z } }
      },
      addObject: (object) => { camViewport()?.referenceImageHost?.().runtime.addObject(object) },
      removeObject: (object) => { camViewport()?.referenceImageHost?.().runtime.removeObject(object) },
      requestRender: () => { camViewport()?.referenceImageHost?.().runtime.requestRender() },
    }
    return { runtimeRef: { current: runtime }, canvasRef }
  }, [layer])
}

/** This view draws handles (the host switch); it places none on edges, faces or planes. */
const TOOLPATH_HOST: InViewHost = {}

export function ToolpathDepthArrow(): ReactElement | null {
  const enabled = useUiPrefs(s => s.editInView)
  const activeId = useCamStore(s => s.project.activeOperationId)
  const setups = useCamStore(s => s.project.setups)
  // a new operation's card has no stored end yet
  const creating = useOperationCreateTarget(t => t !== null)
  const item = useMemo(() => selectedItem({ project: { activeOperationId: activeId, setups } }), [activeId, setups])
  if (!enabled || creating || !item?.op) return null
  // P7-14: the arrows stand along world Z; a tilted setup edits these values on the card only.
  const wcs = setups.find(s => s.id === item.setupId)?.wcs
  if (wcs && setupNeedsMachiningFrame(wcs)) return null
  return <DepthArrowFor setupId={item.setupId} op={item.op} />
}

function DepthArrowFor({ setupId, op }: { setupId: string; op: Operation }): ReactElement | null {
  const word = useText('ui2-operation-card.wo3295')
  const tools = useCamStore(s => s.toolLibrary)
  const plan = useMemo(() => depthPlanOf(op, reauthorsOnCard), [op])
  const stepdown = useMemo(() => stepdownPlanOf(op, reauthorsOnCard), [op])
  const start = useMemo(() => startPlanOf(op, plan), [op, plan])
  const stock = useMemo(() => stockPlanOf(op, reauthorsOnCard), [op])
  const finish = useMemo(() => finishPlanOf(op), [op])
  const layer = useRef<HTMLDivElement | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => { if (layer.current !== host) setHost(layer.current) })
  const { runtimeRef, canvasRef } = useCamRuntime(layer)
  // the move scans run once per operation object, not on every render (selecting an op re-renders)
  const found = useMemo(() => arrowFoot(op.toolpathMoves), [op])
  if (found !== null) footOf.set(op.id, found)
  const foot = found ?? footOf.get(op.id) ?? null
  const stepFound = useMemo(() => foot === null ? null : stepFoot(op.toolpathMoves, foot), [op, foot])
  if (stepFound !== null) stepOf.set(op.id, stepFound)
  const step = stepFound ?? stepOf.get(op.id) ?? foot
  const radius = (tools.find(t => t.id === op.toolId)?.diameter ?? 0) / 2
  const wallFound = useMemo(
    () => stock === null || radius <= 0 ? null : wallFoot(op.toolpathMoves, radius, stock.value, stock.wall),
    [op, radius, stock],
  )
  if (wallFound !== null) wallOf.set(op.id, wallFound)
  const wall = stock === null ? null : wallFound ?? wallOf.get(op.id) ?? null
  const end = plan === null ? null : currentEnd(op, plan)
  const card: HandleCard = useMemo(() => ({
    setField: (id, v) => {
      let refused: string | undefined
      if (id === DEPTH_FIELD && plan !== null) refused = editStoredHeightPlan(setupId, op.id, depthEdits(plan, v))
      else if (id === START_FIELD && start !== null) refused = editStoredHeightPlan(setupId, op.id, startEdits(start, v))
      else if (id === FINISH_FIELD && finish !== null) refused = editStoredOperation(setupId, op.id, finish.key, v)
      else if (id === STEPDOWN_FIELD && stepdown !== null) refused = editStoredOperation(setupId, op.id, stepdown.key, v)
      else if (id === STOCK_FIELD && stock !== null) refused = editStoredOperation(setupId, op.id, stock.key, v)
      // rule 11 and COHESION 13: the reason goes to the console, in the card's own words
      if (refused !== undefined) useCamStore.getState().addConsoleEvent({ severity: 'warning', source: 'toolpath', message: refused, entityRef: { kind: 'op', id: op.id } })
    },
  }), [plan, start, stepdown, stock, finish, setupId, op.id])
  const top = currentTop(op)
  const label = (key: string) => resolveMessage(key as MessageKey)
  const specs: HandleSpec[] = []
  // an Adaptive 3D band's end is its Band bottom row, by that row's own name
  const endLabel = plan !== null && plan.mode !== 'explicit_depth' ? label(plan.labelKey) : word('field.targetEnd')
  if (foot !== null && plan !== null && end !== null) specs.push(depthHandle(foot, end, plan.mode === 'bounded_band' && start?.explicit ? start.value : top, endLabel))
  if (foot !== null && start !== null) specs.push(startHandle(foot, start, end, label(start.labelKey)))
  if (step !== null && stepdown !== null) specs.push(stepdownHandle(step, top, stepdown, label(stepdown.labelKey)))
  if (wall !== null && stock !== null) specs.push(stockHandle(wall, stock, label(stock.labelKey)))
  if (foot !== null && finish !== null) specs.push(finishHandle(foot, top, finish, label(finish.labelKey)))
  if (specs.length === 0) return null
  return (
    <InViewHostContext.Provider value={TOOLPATH_HOST}>
      <div ref={layer} className="inview-layer" data-testid="toolpath-depth-arrow" data-op={op.id}>
        {host !== null && specs.map(spec => {
          // The selected operation's key handle first; tool diameter supplies the wall feature's
          // scale (an allowance of zero must still be editable). Never use the minimum grip length.
          const primary = spec.fieldId === STEPDOWN_FIELD || (stepdown === null && spec.fieldId === DEPTH_FIELD)
          const span = spec.fieldId === STOCK_FIELD ? radius * 2
            : spec.fieldId === DEPTH_FIELD ? Math.abs(top - (end ?? top)) : Math.abs(spec.value)
          return <div key={spec.fieldId} data-view-edit={spec.fieldId} data-density-priority={primary ? 1 : 2}
            data-density-min={primary ? 6 : 18} data-density-world={JSON.stringify([...spec.anchor, span])} data-density-hidden="true">
            <LinearHandle spec={spec} card={card} runtimeRef={runtimeRef} canvasRef={canvasRef} host={host} keys="field" writes="release" />
          </div>
        })}
      </div>
    </InViewHostContext.Provider>
  )
}
