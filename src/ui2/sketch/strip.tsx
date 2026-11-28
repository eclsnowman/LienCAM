// WO-3299: the Sketch strip, as the M1 picture draws it: SKETCH, the definition chip (degrees of
// freedom; an over-defined or redundant sketch opens the conflict card from it), one chip per profile
// (a press selects it in the view) and, on the right, what the armed tool waits for now (today's
// prompt bar words). The snaps and the grid live in the Sketch card.
import { useMemo, useState } from 'react'
import { Button, Card, Pill } from '../../components/kit'
import type { Tone } from '../../components/kit'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { useSketcherTool } from '../../lib/sketch/sketcher'
import { promptBarModel } from '../../lib/sketch/promptBar'
import type { SolveStatus } from '../../lib/sketch/types'
import { ConflictResolutionPanel } from '../../components/panels/sketch/ConflictResolution'
import { Icon } from '../../components/kit/actions/icon'
import { useSketchView } from './session'
import { isEmptySketch, sketchProfiles } from './profiles'
import { freeCurves } from './freeCurves'
import { FreeCurvesList } from './FreeCurvesList'

const wb = (key: string, params?: Record<string, string>) => resolveMessage(`sketch-and-model-workbench:SketchToolbox.${key}` as MessageKey, params)
const own = (key: string, params?: Record<string, string>) => resolveMessage(`ui2-sketch.wo3299:${key}` as MessageKey, params)

/** The chip's words and tone for a verdict: the same states, in the same precedence, as today's
 *  header chip (no verdict yet, failed, fully defined, n degrees of freedom); conflicts win. */
function definitionChip(status: SolveStatus | null, empty = false): { label: string; tone: Tone; troubled: boolean } {
  // review A-23: a sketch with nothing drawn yet says so, not "Not solved"
  if (empty) return { label: own('emptyChip'), tone: 'neutral', troubled: false }
  if (status === null) return { label: wb('notSolved'), tone: 'neutral', troubled: false }
  if (status.solveFailed) return { label: wb('solveFailed2'), tone: 'err', troubled: status.conflicting.length > 0 }
  const conflicting = status.conflicting.length > 0
  const redundant = status.redundant.length > 0
  const base = status.dof === 0 ? wb('fullyDefined') : own('dofChip', { n: String(status.dof) })
  if (conflicting) return { label: wb('overDefinedConflicting', { length: String(status.conflicting.length) }), tone: 'err', troubled: true }
  if (redundant) return { label: `${base} · ${wb('redundantAdvisory', { length: String(status.redundant.length) })}`, tone: 'warn', troubled: true }
  return { label: base, tone: status.dof === 0 ? 'ok' : 'warn', troubled: false }
}

export function SketchStrip() {
  const view = useSketchView()
  const tool = useSketcherTool(s => s.tool)
  const chain = useSketcherTool(s => s.chain)
  const select = useCamStore(s => s.setSketchSelection)
  const [conflictOpen, setConflictOpen] = useState(false)
  const sketch = view?.sketch ?? null
  const selectedIds = view?.selectedIds
  const profiles = useMemo(() => (sketch ? sketchProfiles(sketch) : []), [sketch])
  const prompt = useMemo(
    () => promptBarModel({ tool, chain }, { entities: sketch?.entities ?? [], selectedIds: [...(selectedIds ?? [])] }),
    [tool, chain, sketch, selectedIds],
  )
  const free = useMemo(() => freeCurves(sketch, view?.status ?? null), [sketch, view?.status])
  if (view === null) return null
  const availability = view.solverAvailability
  const chip = availability !== undefined && availability !== 'ready'
    ? { label: resolveMessage(`sketch-and-model-workbench:WorkbenchToolRail.${availability === 'unavailable' ? 'solverUnavailable' : 'solverNotReady'}` as MessageKey), tone: 'neutral' as Tone, troubled: false }
    : definitionChip(view.status, isEmptySketch(sketch))
  let chainNumber = 0
  return (
    <div className="ui2-sketch-strip" data-testid="sketch-strip">
      <span className="ui2-sketch-strip-label">{own('sketch')}</span>
      {(chip.troubled || free.length > 0) && view.host === 'cam' ? (
        <Button kind="latched" form="small" testId="sketch-definition" label={chip.label} on={conflictOpen} onToggle={setConflictOpen} />
      ) : (
        <span className="ui2-sketch-strip-chip" data-tone={chip.tone}><Pill testId="sketch-definition" tone={chip.tone} label={chip.label} /></span>
      )}
      {view.host === 'cam' && (
        <span className="ui2-sketch-strip-profiles" data-testid="sketch-strip-profiles">
          {profiles.map(p => {
            const name = p.label ?? own('profileName', { n: String(++chainNumber) })
            const lit = p.entityIds.every(id => view.selectedIds.includes(id))
            return (
              <button
                key={p.id}
                type="button"
                className="ui2-sketch-strip-profile"
                data-testid={`sketch-strip-profile-${p.id}`}
                aria-pressed={lit}
                onClick={() => select([...p.entityIds])}
              >
                <Icon id={p.shape === 'circle' ? 'circle' : p.shape === 'ellipse' ? 'ellipse' : p.closed ? 'rect' : 'line'} />
                <span>{name}</span>
              </button>
            )
          })}
        </span>
      )}
      <span className="ui2-sketch-strip-hint" data-testid="sketch-strip-hint">{prompt.kind === 'armed' ? prompt.prompt : prompt.hint}</span>
      {conflictOpen && (chip.troubled || free.length > 0) && view.host === 'cam' && (
        <div className="ui2-sketch-conflict" data-testid="sketch-conflict-card">
          <Card title={own(chip.troubled ? 'conflictTitle' : 'freeCurvesTitle')} onClose={() => setConflictOpen(false)} closeLabel={own('close')}>
            {chip.troubled && <ConflictResolutionPanel onClose={() => setConflictOpen(false)} />}
            <FreeCurvesList curves={free} selectedIds={view.selectedIds} onSelect={id => select([id])} />
          </Card>
        </div>
      )}
    </div>
  )
}
