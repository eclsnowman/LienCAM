// P7-24 (from the P7-21 review): the full New Operation editor's Tip offset field reads Auto the way
// the operation card does. An Auto Chamfer shows the value its last generate used (empty, with the
// Auto placeholder, before one), and the tip depth the editor prints is the depth the cut uses:
// the last generate's value, or the speed target the worker starts from when there is none yet.
// Clearing the field goes back to Auto; typing a value makes it a typed one. Display only: the
// toolpath reads params as before.
import { chamferTipOffsetTarget, type ChamferTipOffsetReport } from '../../lib/cam/chamferTipOffset'
import type { ChamferParams } from '../../lib/cam/types'
import type { Tool } from '../../types'

type TipParams = Pick<ChamferParams, 'tipOffset' | 'tipOffsetAuto' | 'chamferWidth'>
type TipTool = Pick<Tool, 'diameter' | 'angleFromAxisDeg' | 'tipDiameter'>

/** The last generate's report, only while it still speaks for this field: an Auto report for an
 *  Auto chamfer whose speed target (tool and width) has not changed since. */
function freshAutoReport(params: TipParams, tool: TipTool | undefined, report: ChamferTipOffsetReport | undefined): ChamferTipOffsetReport | undefined {
  if (params.tipOffsetAuto !== true || report?.auto !== true) return undefined
  if (!tool) return undefined
  const target = chamferTipOffsetTarget(tool, params.chamferWidth)
  if (target === null || report.targetMm === undefined || Math.abs(report.targetMm - target) > 1e-6) return undefined
  return report
}

/** What the field holds: a typed value as typed; Auto shows the value the last generate used, or
 *  nothing (the Auto placeholder) before one. */
export function chamferTipOffsetFieldValue(params: TipParams, tool: TipTool | undefined, report: ChamferTipOffsetReport | undefined): number | undefined {
  if (params.tipOffsetAuto !== true) return params.tipOffset
  return freshAutoReport(params, tool, report)?.usedMm
}

/** The tip offset the cut uses, for the depth the editor prints. Typed: as typed. Auto: the last
 *  generate's value, else the speed target the worker starts from (it only goes shallower where a
 *  wall or floor is in the way, and the field then warns). A bit with no point cuts the stored value. */
export function chamferTipOffsetEffective(params: TipParams, tool: TipTool | undefined, report: ChamferTipOffsetReport | undefined): number {
  if (params.tipOffsetAuto !== true) return params.tipOffset
  const fresh = freshAutoReport(params, tool, report)
  if (fresh) return fresh.usedMm
  const target = tool ? chamferTipOffsetTarget(tool, params.chamferWidth) : null
  return target ?? params.tipOffset
}

/** The field's edit: a number is a typed value; empty goes back to Auto and keeps the last typed
 *  value underneath, as the card does. */
export function chamferTipOffsetEdit<P extends TipParams>(params: P, value: number | undefined): P {
  return value === undefined
    ? { ...params, tipOffsetAuto: true }
    : { ...params, tipOffset: value, tipOffsetAuto: false }
}
