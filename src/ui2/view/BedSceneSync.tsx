// UI M3 (lane B2): keeps the 3D view on the active bed (bedScene.ts). It draws nothing itself:
// it hands the plan to the viewport (setBedScene) after the scene syncs of that change have run
// (stock drawn as the M1 Setup picture's dashed outline),
// puts back the parts and travel it stops holding, and clears it all when the view leaves. A newly
// opened project, or a move to another bed, frames the active setup's stock and parts. In Toolpath
// and Simulate a selected part has no move gizmo.
import { useEffect } from 'react'
import { activeSetupPartTurn, partBasePlacement, useCamStore } from '../../store'
import { partWorldTransformAsSetupHoldsIt } from '../../store/partTransform'
import type { BedSceneDraw } from '../../lib/viewport/CNCViewport'
import type { Project, Vec3 } from '../../types'
import { machineTravel } from '../../types'
import { bedSceneKey, planBedScene, type BedScenePlan } from './bedScene'
import { drawMissingGear, gearShapeKey, type GearDrawTarget } from './gearDrawing'
import { loadCachedSTL } from '../../lib/stlCache'
import { designFocusHiddenIds, useOpenPartId } from '../model/openPart'

interface BedSceneTarget {
  setBedScene?(scene: BedSceneDraw | null): void
  setPartTransform?(id: string, position: Vec3, rotation: Vec3): void
  setMachineTravel?(travel: Vec3): void
  frameBedScene?(settleMs?: number, force?: boolean): void
  setPartGizmoAllowed?(allowed: boolean): void
  setSelectedPart?(id: string | null): void
  selectedPartId?: string | null
}

const target = (): BedSceneTarget | undefined => Reflect.get(window, '__cncViewport') as BedSceneTarget | undefined

// One view: what the bed scene holds now (kept across the remount a tab change makes).
let mounted = 0
let held: { poses: Set<string>; travel: boolean } = { poses: new Set(), travel: false }
let cached: { project: Project; plan: BedScenePlan; key: string } | null = null
// The project and bed the view was last framed on (a tab change does not frame again).
let framedOn = ''
function planOf(project: Project): { plan: BedScenePlan; key: string } {
  if (cached?.project !== project) {
    const plan = planBedScene(project)
    cached = { project, plan, key: bedSceneKey(plan) }
  }
  return cached
}

/** Put a part back where the view draws it without a link (its own pose, a second side turned). */
function restorePart(vp: BedSceneTarget, project: Project, id: string): void {
  const geo = project.geometry.find(g => g.id === id)
  const base = geo ? partBasePlacement(project, geo) : null
  if (!geo || !base) return
  const pose = partWorldTransformAsSetupHoldsIt(base, activeSetupPartTurn(project, geo))
  vp.setPartTransform?.(id, pose.position, pose.rotation)
}

export function BedSceneSync() {
  const key = useCamStore(s => planOf(s.project).key)
  // A new view mode builds a new viewport; it gets the bed scene again.
  const mode = useCamStore(s => s.viewer.mode)
  // A project being opened is framed once it is in.
  const opening = useCamStore(s => s.projectOpen !== null)
  // Design redo step 2: the part Design has open, and its rows (a row added or removed changes it)
  const openPart = useOpenPartId()
  const rowCount = useCamStore(s => s.project.geometry.length)

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const vp = target()
      if (!vp?.setBedScene) return
      const project = useCamStore.getState().project
      const { plan } = planOf(project)
      const focus = designFocusHiddenIds(project, mode, openPart)
      const hiddenIds = focus === null ? plan.hiddenIds : [...new Set([...plan.hiddenIds, ...focus])]
      vp.setBedScene({ hiddenIds, stockIds: plan.stockIds, poses: plan.poses, copies: plan.copies, stockStyle: 'outline', holes: plan.holes, keepOuts: plan.keepOuts, seeThrough: plan.seeThrough })
      const now = new Set(plan.poses.map(p => p.id))
      for (const id of held.poses) if (!now.has(id)) restorePart(vp, project, id)
      if (plan.travel) vp.setMachineTravel?.(plan.travel)
      else if (held.travel) vp.setMachineTravel?.(machineTravel(project.machine))
      held = { poses: now, travel: plan.travel !== null }
      // Parts are placed in Setup and Design; Toolpath and Simulate show a selected part without
      // the move gizmo over it.
      vp.setPartGizmoAllowed?.(mode !== 'toolpath' && mode !== 'simulation')
      const on = `${project.id}/${plan.bedId ?? ''}`
      if (on !== framedOn && !opening) {
        const changedBed = framedOn.startsWith(`${project.id}/`)
        framedOn = on
        vp.frameBedScene?.(undefined, changedBed)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [key, mode, opening, openPart, rowCount])

  // A-15: a card's OK, a setup pick or a workspace change clears the selected part in the store;
  // the view drops that part's highlight and move handle with it, so no handle is left drawn on a
  // part nothing selects.
  const selected = useCamStore(s => s.viewer.selectedGeometryId)
  useEffect(() => {
    if (selected !== null) return
    const vp = target()
    if (vp?.selectedPartId) vp.setSelectedPart?.(null)
  }, [selected])

  // Gear placed from the Shop library or a machine kit is drawn as soon as its rows arrive.
  const gearKey = useCamStore(s => gearShapeKey(s.project))
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const vp = target() as (BedSceneTarget & Partial<GearDrawTarget>) | undefined
      // A project being opened draws its own rows.
      if (!vp?.hasPart || !vp.addSTL || useCamStore.getState().projectOpen) return
      void drawMissingGear(vp as GearDrawTarget, useCamStore.getState().project, loadCachedSTL)
    })
    return () => cancelAnimationFrame(frame)
  }, [gearKey, mode])

  // A tab change remounts this with the next workspace's overlays; the scene is cleared only when
  // no view keeps it a frame later, so a tab change never flashes the hidden bodies.
  useEffect(() => {
    mounted += 1
    return () => {
      mounted -= 1
      requestAnimationFrame(() => {
        const vp = target()
        if (mounted > 0 || !vp?.setBedScene) return
        const project = useCamStore.getState().project
        vp.setBedScene(null)
        vp.setPartGizmoAllowed?.(true)
        for (const id of held.poses) restorePart(vp, project, id)
        if (held.travel) vp.setMachineTravel?.(machineTravel(project.machine))
        held = { poses: new Set(), travel: false }
      })
    }
  }, [])

  return null
}
