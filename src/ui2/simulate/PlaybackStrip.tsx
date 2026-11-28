// WO-3297 (UI M2 W2-4): the playback strip item of the Simulate workspace (approved picture):
// PLAYBACK, to start, play and to end, speed (Owner 2026-11-10), the elapsed time, one bar with a segment per operation (its
// name is the segment's tooltip; the scrubber is the bar) and the total time. M3 B12:
// the strip is only the timeline (toolpath-simulate.png, callout 5): the tool's WCS X Y Z and the
// move moved to the Simulation card's Now rows, and a long stock carve shows its progress here, as
// the shipped panel's "Simulating n%" bar did. It drives the clock SimulationPanel owns, through
// simController.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react'
import { getLiveDeviation, subscribeLiveDeviation } from '../../lib/simulation/liveDeviation'
import { useText } from '../../i18n'
import { Button } from '../../components/kit'
import { useTooltip } from '../../components/kit/surfaces/tooltip'
import { simActions } from '../../components/simulation/simController'
import { formatClock, playPause, useSimulate } from './useSimulate'
import { barSpans, barToMs, msToBar, scrubKeyTarget, segmentIndexAt, type BarSpan } from './playbackKeys'
import { PlaybackSpeed } from './PlaybackSpeed'
import './simulate.css'

// P1-92: the range runs over the bar's drawn position (0 to the run's total, so before layout it
// is the program time itself), so the thumb stands where the segments are drawn; THUMB_PX is the
// thumb's width (its centre travels the width less the thumb).
const THUMB_PX = 3

const NOTHING = { ready: false as const, reason: 'cam-operations-new-operation:SimulationPanel.Generate_an_operation_to_simulate' as const }

export function PlaybackStrip() {
  const t = useText('ui2-simulate-view.wo3297')
  const { sim } = useSimulate()
  const act = simActions()
  const idle = sim.idle
  const total = Math.max(0, sim.totalMs)
  const now = Math.min(sim.positionMs, total)
  const text = t('positionText', { now: formatClock(now), total: formatClock(total) })
  const segments = sim.ops.length > 0 ? sim.ops : [{ id: '-', name: '', startMs: 0, endMs: Math.max(1, total) }]
  // the scrubber covers the segments, so their names reach the operator through its own tooltip,
  // anchored to the segment under the pointer (Simulate controls audit: the names never showed)
  const segRefs = useRef<(HTMLDivElement | null)[]>([])
  const [hovered, setHovered] = useState(-1)
  const tip = useTooltip(segments[hovered]?.name ?? '')
  const onBarMove = (e: MouseEvent<HTMLInputElement>) => {
    const boxes = segRefs.current.slice(0, segments.length).map(el => { const r = el?.getBoundingClientRect(); return { left: r?.left ?? 0, right: r?.right ?? -1 } })
    const i = segmentIndexAt(e.clientX, boxes)
    if (i !== hovered) setHovered(i)
  }
  // anchor once the tooltip holds the new name (its hover only takes while it has words)
  const anchorTip = tip.props.onMouseEnter
  const closeTip = tip.props.onMouseLeave
  useEffect(() => {
    closeTip()
    const el = segRefs.current[hovered]
    if (el && segments[hovered]?.name) anchorTip({ currentTarget: el } as unknown as MouseEvent<HTMLElement>) // the tip only reads currentTarget
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-anchor only when the hovered segment changes
  }, [hovered])
  // P1-92: the segments' drawn spans along the bar, re-read when the bar or the run changes size.
  const scrubberRef = useRef<HTMLInputElement | null>(null)
  const [spans, setSpans] = useState<BarSpan[]>(() => barSpans(segments, [], 0, 0, total))
  const opsKey = segments.map(seg => `${seg.id}:${seg.startMs}:${seg.endMs}`).join('|')
  useLayoutEffect(() => {
    const measure = () => {
      const r = scrubberRef.current?.getBoundingClientRect()
      const boxes = segRefs.current.slice(0, segments.length).map(el => { const b = el?.getBoundingClientRect(); return { left: b?.left ?? 0, right: b?.right ?? 0 } })
      setSpans(barSpans(segments, boxes, (r?.left ?? 0) + THUMB_PX / 2, (r?.width ?? 0) - THUMB_PX, total))
    }
    measure()
    const el = scrubberRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opsKey stands for the segments' times
  }, [opsKey, total])
  // P1-92: while the pointer drags, the thumb stays where the pointer put it (the published
  // position is throttled, so the bar would pull the thumb back between updates) and the panel
  // previews the stock instead of carving it per move; release carves it exactly.
  const [dragBar, setDragBar] = useState<number | null>(null)
  const draggingRef = useRef(false)
  const endDrag = () => {
    if (!draggingRef.current) return
    draggingRef.current = false
    window.removeEventListener('pointerup', endDrag)
    window.removeEventListener('pointercancel', endDrag)
    act?.scrubEnd?.()
  }
  const startDrag = () => {
    tip.props.onMouseLeave()
    if (idle || draggingRef.current) return
    draggingRef.current = true
    window.addEventListener('pointerup', endDrag)
    window.addEventListener('pointercancel', endDrag)
    act?.scrubStart?.()
  }
  useEffect(() => () => endDrag(), []) // eslint-disable-line react-hooks/exhaustive-deps -- unmount mid-drag settles once
  useEffect(() => { if (!draggingRef.current) setDragBar(null) }, [now, opsKey, total])
  const barValue = dragBar ?? Math.round(msToBar(now, spans, total) * total)
  // LATER-13 row B: one warning icon where the live deviation colours first showed a gouge; its
  // hover names the operation, a press goes there. Only while the live colours are on.
  const live = useSyncExternalStore(subscribeLiveDeviation, getLiveDeviation, getLiveDeviation)
  const gouge = live.live && live.firstGouge && total > 0 ? live.firstGouge : null
  const onScrub = (bar: number) => {
    if (draggingRef.current) setDragBar(bar)
    act?.seek(total > 0 ? Math.round(barToMs(bar / total, spans, total)) : 0)
  }
  const onScrubKey = (e: KeyboardEvent<HTMLInputElement>) => {
    tip.props.onKeyDown(e)
    const to = scrubKeyTarget(e.key, e.shiftKey, now, total)
    if (to === null || idle) return
    e.preventDefault()
    act?.seek(to)
  }
  return (
    <div className="ui2-playback" data-testid="sim-strip" data-idle={idle}>
      <span className="ui2-playback-label">{t('stripLabel')}</span>
      {/* Owner 11-07: the strip uses the flat transport glyphs; the angled ribbon slabs looked malformed here */}
      <Button kind="momentary" form="icon" icon="step-first" testId="sim-strip-start" label={t('actRewind')}
        onPress={() => act?.rewind()} availability={idle ? NOTHING : undefined} />
      <Button kind="momentary" form="icon" icon={sim.playing ? 'pause-bars' : 'step-next'} testId="sim-strip-play" label={sim.playing ? t('stripPause') : t('stripPlay')}
        emphasis={sim.playing ? 'primary' : undefined} onPress={playPause} availability={idle ? NOTHING : undefined} />
      <Button kind="momentary" form="icon" icon="step-last" testId="sim-strip-end" label={t('actSkipEnd')}
        onPress={() => act?.skipEnd()} availability={idle ? NOTHING : undefined} />
      <PlaybackSpeed testId="sim-strip-speed" />
      <span className="ui2-playback-time" data-testid="sim-strip-time">{formatClock(now)}</span>
      <div className="ui2-playback-bar" data-testid="sim-strip-bar">
        <div className="ui2-playback-segments" aria-hidden="true">
          {segments.map((seg, i) => (
            <div key={seg.id} className="ui2-playback-seg" data-tooltip={seg.name || undefined} data-hovered={i === hovered || undefined}
              ref={el => {
                segRefs.current[i] = el
                el?.style.setProperty('--seg-w', String(Math.max(1, seg.endMs - seg.startMs)))
                el?.style.setProperty('--seg-done', String(Math.max(0, Math.min(1, (now - seg.startMs) / Math.max(1, seg.endMs - seg.startMs)))))
              }}>
              <span className="ui2-playback-seg-track"><span className="ui2-playback-seg-fill" /></span>
            </div>
          ))}
        </div>
        <input
          type="range"
          className="ui2-playback-scrubber"
          data-testid="sim-strip-scrubber"
          aria-label={t('position')}
          aria-valuetext={text}
          ref={scrubberRef}
          min={0}
          max={total}
          step={1}
          value={barValue}
          disabled={idle}
          data-kit-tipped={tip.props['data-kit-tipped']}
          aria-describedby={tip.props['aria-describedby']}
          onChange={e => onScrub(Number(e.target.value))}
          onKeyDown={onScrubKey}
          onMouseMove={onBarMove}
          onMouseLeave={() => setHovered(-1)}
          onPointerDown={startDrag}
          onMouseDown={() => tip.props.onMouseLeave()}
        />
        {tip.tip}
        {gouge && (
          <span className="ui2-playback-gouge" data-testid="sim-strip-gouge" data-at-ms={gouge.atMs}
            ref={el => el?.style.setProperty('--gouge-at', String(Math.max(0, Math.min(1, msToBar(gouge.atMs, spans, total)))))}>
            <Button kind="momentary" form="icon" icon="warning" testId="sim-strip-gouge-go"
              label={gouge.opName ? t('liveGougeOp', { op: gouge.opName }) : t('liveGouge')} onPress={() => act?.seek(gouge.atMs)} />
          </span>
        )}
      </div>
      <span className="ui2-playback-total" data-testid="sim-strip-total">{formatClock(total)}</span>
      {sim.carvePct !== null && (
        <span className="ui2-playback-carve" role="status" data-testid="sim-strip-carve">
          <progress max={100} value={sim.carvePct} aria-label={t('carving', { pct: sim.carvePct })} />
          <span>{t('carving', { pct: sim.carvePct })}</span>
        </span>
      )}
    </div>
  )
}
