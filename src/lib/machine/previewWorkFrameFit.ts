import type { MachineConfig } from '../../types'
import type { WcsId } from './types'
import type { PreviewModel } from './previewGeometry'
import type { ResolvedMachineMotion } from './resolvedMachineMotion'
import type { AxisEnvelopeFit, EnvelopeFitState, ProgramEnvelopeFit } from './machineEnvelope'
import { transferCheckJobFromPreview } from './programContext'
import { checkJobAgainstMachine, type TransferWorkOffset } from './transferCheck'

/** P4-MACHINE-OBS item 1: the table fit of a file that switches G5x frames.
 *  One aggregate work box shifted by one offset means nothing across frames,
 *  so each move is placed in the frame it commands, by the load check's own
 *  per-frame placement (G53, rotations and incremental targets included).
 *  Display assessment only: nothing is staged or written.
 *
 *  Undefined for a one-frame file (the caller keeps its own fit). `fit` null
 *  when a frame the file uses has no work zero yet (silent, as WO-1999). The
 *  axis ranges are machine coordinates, as every fit's are. */
export function previewWorkFrameFit(
  model: PreviewModel,
  activeWcs: WcsId | null,
  offsets: Readonly<Record<string, readonly number[]>>,
  rotations: Readonly<Record<string, number>>,
  machine: MachineConfig,
  motion: ResolvedMachineMotion,
): { fit: ProgramEnvelopeFit | null; wcs: string } | undefined {
  const frames = [...new Set(model.moves.filter((m) => m.coordinateFrame === 'work')
    .map((m) => m.workCoordinateSystem ?? activeWcs))]
  if (frames.length <= 1) return undefined
  const wcs = frames.filter(Boolean).join(' / ')
  const byWcs: Partial<Record<WcsId, TransferWorkOffset>> = {}
  for (const frame of frames) {
    const row = frame ? offsets[frame] : undefined
    if (!frame || !row || row.length < 3 || !row.slice(0, 3).every(Number.isFinite)
      || row.slice(0, 3).every((v) => v === 0)) return { fit: null, wcs }
    byWcs[frame] = { x: row[0], y: row[1], z: row[2], rotationDeg: rotations[frame] ?? 0 }
  }
  const job = transferCheckJobFromPreview(model)
  // Motion before the file's first G5x runs in the controller's active frame.
  if (activeWcs) {
    job.moves = job.moves.map((m) => (m.coordinateFrame === 'work' && !m.workCoordinateSystem
      ? { ...m, workCoordinateSystem: activeWcs } : m))
  }
  const axes = new Map<AxisEnvelopeFit['axis'], { fit: AxisEnvelopeFit; states: Set<EnvelopeFitState> }>()
  checkJobAgainstMachine(job, machine, { byWcs }, motion, (fit) => {
    for (const axis of fit.axes) {
      const previous = axes.get(axis.axis)
      if (!previous) { axes.set(axis.axis, { fit: { ...axis }, states: new Set([axis.state]) }); continue }
      previous.fit.programMin = Math.min(previous.fit.programMin, axis.programMin)
      previous.fit.programMax = Math.max(previous.fit.programMax, axis.programMax)
      previous.states.add(axis.state)
    }
  })
  // Wholly off only when every frame's moves are off on that axis; any frame
  // not inside makes it partly off; otherwise inside.
  for (const { fit, states } of axes.values()) {
    fit.state = states.size === 1 ? [...states][0] : states.has('outside') || states.has('partial') ? 'partial' : 'inside'
  }
  if (axes.size === 0) return { fit: null, wcs }
  const ordered = [...axes.values()].map((a) => a.fit).sort((a, b) => 'xyz'.indexOf(a.axis) - 'xyz'.indexOf(b.axis))
  const offending = ordered.filter((a) => a.state !== 'inside')
  const state: EnvelopeFitState = offending.some((a) => a.state === 'outside') ? 'outside' : offending.length ? 'partial' : 'inside'
  return { fit: { state, axes: ordered, offending }, wcs }
}
