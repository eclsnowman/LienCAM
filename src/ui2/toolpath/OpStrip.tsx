// WO-3296 / M3 B7: the Toolpath strip, as the job timeline (option A, 10-31; the plan's
// toolpath-strip.png, which reads like M1's 5-simulate playback strip): the setup, Play (the setup
// in place, Play mode), the time where the selection starts, one bar per operation as long as its
// run time (grey until generated), the total, how many are generated and Generate all. A press on a
// bar selects that operation (tree and Properties follow); dragging across the bars scrubs the
// selection. Names show where they fit; the rest are counted as "+n more".
// While toolpaths generate, bars fill as their operations finish, an operation that failed turns its
// bar red (pressing it selects it and the strip shows why), and the run's one-line summary stays
// until the next action. WO-3375: what is computing, how far, for how long and Cancel are on the one
// progress card (../jobs), not here: one progress surface per job.
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useText } from '../../i18n'
import { Button } from '../../components/kit'
import { useCamStore } from '../../store'
import type { Operation } from '../../types'
import type { MessageKey } from '../../notices/types'
import { generateAll, selectOperation } from './actions'
import { enterPlayMode, formatPlayTime } from './play'
import { useGenerationRun } from './generationRun'
import { plainEngineError } from '../operation-card/operationState'

import { isPartialResult } from './resultState'
// eslint-disable-next-line liencam-ui/no-engine-import -- beta release lint (P4-7 dry run 11-26); tracked for a view-model hook after beta
import { partGridCutTimeMs } from '../../lib/cam/operationSuppression'

const NS = 'ui2-toolpath-post.wo3296'
/** A bar's weight when its operation has no run time yet (never generated, nothing known). */
const UNKNOWN_MS = 60_000

/** Each operation's run time for the timeline: its estimate, or the mean of the known ones. */
function timelineWeights(ops: readonly Operation[]): number[] {
  const known = ops.map(o => o.estimatedCutTimeMs).filter((ms): ms is number => typeof ms === 'number' && ms > 0)
  const fallback = known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : UNKNOWN_MS
  return ops.map(o => (typeof o.estimatedCutTimeMs === 'number' && o.estimatedCutTimeMs > 0 ? o.estimatedCutTimeMs : fallback))
}

type BarState = 'ready' | 'computing' | 'error' | 'pending'
function barState(op: Operation): BarState {
  if (op.status === 'ready') return 'ready'
  if (op.status === 'computing') return 'computing'
  if (op.status === 'error' || op.status === 'unsupported') return 'error'
  return 'pending'
}

export function OpStrip() {
  const t = useText(NS)
  const project = useCamStore(s => s.project)
  const setup = useCamStore(s => s.project.setups.find(x => x.id === s.project.activeSetupId) ?? s.project.setups[0])
  const activeId = useCamStore(s => s.project.activeOperationId)
  const barsRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const run = useGenerationRun()
  const ops = setup?.operations ?? []
  const names = ops.map(o => o.name).join('\u0000')

  // names show where they fit: after layout, a name wider than its bar is counted instead
  useLayoutEffect(() => {
    const el = barsRef.current
    if (!el) return
    const measure = () => {
      const next = new Set<string>()
      for (const name of el.querySelectorAll<HTMLElement>('[data-op-name]')) {
        if (name.scrollWidth > name.clientWidth + 1) next.add(name.dataset.opName ?? '')
      }
      setHidden(prev => (prev.size === next.size && [...next].every(id => prev.has(id)) ? prev : next))
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [names])

  if (!setup) return null
  const weights = timelineWeights(ops.map(op => ({ ...op,
    estimatedCutTimeMs: partGridCutTimeMs(op, { project, setup }) ?? op.estimatedCutTimeMs,
  })))
  const total = ops.reduce((sum, o, i) => sum + (o.enabled ? weights[i] : 0), 0)
  const at = Math.max(0, ops.findIndex(o => o.id === activeId))
  const startMs = activeId === null ? 0 : ops.slice(0, at).reduce((sum, o, i) => sum + (o.enabled ? weights[i] : 0), 0)
  const done = ops.filter(o => o.status === 'ready').length
  const partial = ops.filter(o => o.enabled && isPartialResult(o)).length
  const more = hidden.size
  const running = run.startedAt !== null
  const selectedOp = ops.find(o => o.id === activeId)
  const failed = !running && selectedOp !== undefined && barState(selectedOp) === 'error' ? selectedOp : undefined

  // pressing or dragging over the bars selects the operation under the pointer
  const pickAt = (e: ReactPointerEvent<HTMLDivElement>) => {
    const bar = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-op-bar]')
    const id = bar?.dataset.opBar
    if (id && id !== useCamStore.getState().project.activeOperationId) selectOperation(setup.id, id)
  }
  return (
    <div className="ui2-opstrip ui2-timeline" data-testid="ui2-opstrip">
      <span className="ui2-opstrip-setup">{setup.name}</span>
      {/* Play plays this setup in place: the strip becomes the playback strip, Play where it was */}
      <Button kind="momentary" form="icon" icon="simulate" label={t('actPlayJob')} testId="ui2-opstrip-play" onPress={enterPlayMode}
        availability={ops.length === 0 ? { ready: false, reason: `${NS}:reasonNoOperations` as MessageKey } : undefined} />
      <span className="ui2-timeline-time" data-testid="ui2-timeline-time">{formatPlayTime(startMs)}</span>
      <div
        className="ui2-timeline-bars" ref={barsRef} role="group" aria-label={setup.name} data-testid="ui2-timeline-bars"
        onPointerDown={e => { dragging.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); pickAt(e) }}
        onPointerMove={e => { if (dragging.current) pickAt(e) }}
        onPointerUp={e => { dragging.current = false; e.currentTarget.releasePointerCapture?.(e.pointerId) }}
        onPointerCancel={() => { dragging.current = false }}
      >
        {ops.map((op, i) => (
          <button
            key={op.id}
            type="button"
            className="ui2-timeline-bar"
            data-op-bar={op.id}
            data-state={barState(op)}
            data-muted={!op.enabled}
            aria-pressed={op.id === activeId}
            aria-label={op.name}
            data-tooltip={barState(op) === 'error' && op.errorMessage ? t('runError', { name: op.name, error: plainEngineError(op.errorMessage) ?? '' }) : op.name}
            data-testid={`ui2-opstrip-${op.id}`}
            ref={el => { el?.style.setProperty('--seg-w', String(Math.max(1, Math.round(weights[i] / 1000)))) }}
            onClick={() => selectOperation(setup.id, op.id)}
          >
            <span className="ui2-timeline-name" data-op-name={op.id} data-hidden={hidden.has(op.id)}>{op.name}</span>
            <span className="ui2-timeline-track">
              {op.status === 'computing' && (
                <span className="ui2-timeline-fill" data-testid={`ui2-timeline-fill-${op.id}`}
                  ref={el => { el?.style.setProperty('--fill', `${Math.round((typeof op.progress === 'number' ? op.progress : 0) * 100)}%`) }} />
              )}
            </span>
            {i === ops.length - 1 && more > 0 && <span className="ui2-timeline-more" data-testid="ui2-timeline-more">{t('stripMore', { n: more })}</span>}
          </button>
        ))}
      </div>
      <span className="ui2-timeline-total" data-testid="ui2-timeline-total">{formatPlayTime(total)}</span>
      {failed && (
        <span className="ui2-timeline-error" data-testid="ui2-timeline-error" role="status">
          {t('runError', { name: failed.name, error: plainEngineError(failed.errorMessage) ?? '' })}
        </span>
      )}
      {!running && !failed && run.summary && (
        <span className="ui2-timeline-summary" data-testid="ui2-timeline-summary" data-errors={run.summary.errors > 0}>
          {run.summary.errors > 0
            ? t('runSummaryErrors', { generated: run.summary.generated, count: run.summary.errors, time: formatPlayTime(run.summary.ms) })
            : t('runSummary', { count: run.summary.generated, time: formatPlayTime(run.summary.ms) })}
        </span>
      )}
      {!running && ops.length > 0 && (
        <span className="ui2-opstrip-sum" data-testid="ui2-opstrip-sum" data-all={done === ops.length && partial === 0} data-partial={partial > 0}>
          {partial > 0 ? t('stripPartial', { done, count: ops.length, partial }) : t('stripGenerated', { done, count: ops.length })}
        </span>
      )}
      {ops.length > 0 && (
        <Button kind="momentary" emphasis="primary" label={t('actGenerateAll')} testId="ui2-opstrip-generate-all" onPress={generateAll} />
      )}
    </div>
  )
}
