// M3 (B3): Close jaws on stock. The vise starts on the stock, so this is the menu's first jaw
// entry; Close on part (the vise's Properties) stays for later operations once the part is free of
// the stock. The opening is the stock's width across the jaw's travel, kept within the travel, and
// it is written as the same numeric opening the operator types, so it saves, reopens and undoes
// like a typed one.
import { computeSceneStockBounds } from '../../store/dispatchGeo'
import { setupProvenStockId, smartHeightStockBounds, useCamStore } from '../../store'
import { poseToMat4, transformDirection } from '../../lib/workholding/pose'
import { resolveJointValue } from '../../lib/workholding/resolveWorkholding'
import { viseMembershipOfInstance } from '../../lib/workholding/vise'
import { units } from '../../lib/units'
import { textFor } from '../../i18n'
import type { Project, Vec3 } from '../../types'
import { AREA } from './targets'
import { setSetupJawOpening } from '../../store/slices/workholding'

type Box = { readonly min: Vec3; readonly max: Vec3 }

/** The stock the active setup holds, in world coordinates: its own stock, else the scene's. */
export function activeStockBox(project: Project): Box | null {
  const setup = project.setups.find(s => s.id === project.activeSetupId) ?? project.setups[0]
  const stockId = setup === undefined ? undefined : setupProvenStockId(setup, project)
  const own = stockId === undefined ? null : smartHeightStockBounds(project, stockId)
  const box = own ?? computeSceneStockBounds(project.geometry, project.sceneStock, project.modelItemPlacements ?? [])
  if (!box) return null
  const size = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z]
  return size.every(v => Number.isFinite(v) && v >= 0) && size.some(v => v > 0) ? box : null
}

export interface CloseOnStockResult {
  readonly openingMm: number
  /** The stock's extent across the jaw. */
  readonly widthMm: number
  readonly atTravelEnd: boolean
}

/** Where the vise's moving jaw goes to close on `box`; null for an unknown vise or one with no slide. */
export function closeOnStock(project: Pick<Project, 'workholding'>, instanceId: string, box: Box): CloseOnStockResult | null {
  const membership = viseMembershipOfInstance(project.workholding, instanceId)
  const moving = membership?.moving
  if (!membership || !moving?.joint) return null
  const joint = resolveJointValue(moving.joint, membership.instance.jointValuesMm?.[moving.id])
  if (!joint.axis) return null
  const a = transformDirection(poseToMat4(membership.instance.worldPose), joint.axis)
  const length = Math.hypot(a.x, a.y, a.z)
  if (!(length > 0)) return null
  // an axis-aligned box measured along a direction: the sum of its sides weighted by the direction
  const widthMm = (Math.abs(a.x) * (box.max.x - box.min.x) + Math.abs(a.y) * (box.max.y - box.min.y) + Math.abs(a.z) * (box.max.z - box.min.z)) / length
  const minMm = Math.min(moving.joint.minMm, moving.joint.maxMm)
  const maxMm = Math.max(moving.joint.minMm, moving.joint.maxMm)
  const openingMm = Math.min(maxMm, Math.max(minMm, widthMm))
  return { openingMm, widthMm, atTravelEnd: openingMm !== widthMm }
}

/** Whether a vise can close on the active setup's stock now (the menu offers the entry then). */
export function canCloseOnStock(instanceId: string): boolean {
  const project = useCamStore.getState().project
  const box = activeStockBox(project)
  return box !== null && closeOnStock(project, instanceId, box) !== null
}

/** Close the vise on the active setup's stock, for that setup, and say what it did in the console. */
export function runCloseOnStock(instanceId: string): void {
  const store = useCamStore.getState()
  const project = store.project
  const box = activeStockBox(project)
  const membership = viseMembershipOfInstance(project.workholding, instanceId)
  const result = box === null ? null : closeOnStock(project, instanceId, box)
  if (!result || !membership?.moving) return
  // the opening is per setup (plan: jaws in each setup); with no setup it is the vise's own
  const used = project.activeSetupId
    ? setSetupJawOpening(project.activeSetupId, instanceId, membership.moving.id, result.openingMm)
    : store.setWorkholdingJointValue(instanceId, membership.moving.id, result.openingMm)
  if (used == null) return
  const len = (mm: number) => units.formatLength(mm, { trim: true, withUnit: true })
  const t = textFor(AREA)
  store.addConsoleEvent({
    severity: 'info',
    source: 'workholding',
    message: t(result.atTravelEnd ? 'closedOnStockAtEnd' : 'closedOnStock', { vise: membership.definition.name, opening: len(used), width: len(result.widthMm) }),
  })
}
