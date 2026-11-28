// WO-3309: the Import card. A DXF or SVG is read into native sketch geometry and shown as a result
// (closed shapes, open chains, gaps closed, doubled lines merged, layers) before Import commits it
// to the open sketch as one undo step.
//
// Review A-11: a PNG or JPG is traced the same way, off the page's thread (./pictureTrace), and shown
// as a preview with its size and shape count; width and threshold re-trace it in place, and only
// Import puts it into the sketch. It used to go straight in, with no preview and the page frozen.
import { useEffect, useRef, useState } from 'react'
import { Button, NumberField, PropRow, Section, Toggle, WarnSign } from '../../components/kit'
import { useText } from '../../i18n'
import { READY } from '../../commands/types'
import type { MessageKey } from '../../notices/types'
import { importDrawingIntoSketch, type DrawingImport, type DrawingKind } from '../../lib/sketch/import'
import { assertDxfSizeWithinLimit } from '../../lib/import/dxfLimits'
import type { GreyBitmap } from '../../lib/import/rasterTrace'
import type { Loop2D } from '../../types'
import { sketcherDocument, sketcherTools } from '../../lib/sketch/sketcher'
import { units } from '../../lib/units'
import { useUiPrefs } from '../../store/uiPrefs'
import { closeCard, SKETCH_IMPORT_ACCEPT, takePendingImport } from './cards'
import { decodePicture, tracePicture, type PictureTrace } from './pictureTrace'

const AREA = 'ui2-sketch-import.wo3309'

interface Loaded {
  readonly name: string
  readonly kind: DrawingKind
  readonly text: string
  readonly result: DrawingImport
}

function drawingKind(name: string): DrawingKind | 'picture' | null {
  const ext = name.split('.').pop()?.toLowerCase()
  if (ext === 'dxf' || ext === 'svg') return ext
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') return 'picture'
  return null
}

interface Picture {
  readonly name: string
  readonly bitmap: GreyBitmap
}

/** A traced picture's outline drawn small: shapes filled, holes cut out (even-odd), y up. */
function TracePreview({ trace, label }: { trace: PictureTrace; label: string }) {
  const r = (v: number) => Math.round(v * 1000) / 1000
  const d = (l: Loop2D) => l.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${r(p.x)} ${r(trace.heightMm - p.y)}`).join(' ') + ' Z'
  return (
    <svg className="ui2-sketch-import-preview" data-testid="sketch-import-preview" role="img" aria-label={label}
      viewBox={`0 0 ${trace.widthMm} ${trace.heightMm}`} preserveAspectRatio="xMidYMid meet">
      <rect className="ui2-sketch-import-preview-page" x={0} y={0} width={trace.widthMm} height={trace.heightMm} />
      <path className="ui2-sketch-import-preview-ink" fillRule="evenodd" d={trace.loops.map(d).join(' ')} />
    </svg>
  )
}

export function SketchImportCard() {
  const t = useText(AREA)
  const fileRef = useRef<HTMLInputElement>(null)
  const keepOrigin = useUiPrefs(s => s.dxfKeepOrigin)
  const setKeepOrigin = useUiPrefs(s => s.setDxfKeepOrigin)
  const [traceWidthMm, setTraceWidthMm] = useState(100)
  const [traceThreshold, setTraceThreshold] = useState(128)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [picture, setPicture] = useState<Picture | null>(null)
  // The last answer from the trace, and what it was traced from: it is current while the picture,
  // width and threshold still match, and its preview stays up while a newer trace runs.
  const [answer, setAnswer] = useState<{ picture: Picture; widthMm: number; threshold: number; trace: PictureTrace | null; error: string | null } | null>(null)
  const traceSeq = useRef(0)
  const current = answer !== null && answer.picture === picture && answer.widthMm === traceWidthMm && answer.threshold === traceThreshold
  const tracing = picture !== null && !current
  const trace = answer !== null && answer.picture === picture ? answer.trace : null
  const traceError = current ? answer.error : null

  // Re-trace the chosen picture whenever it, its width or its threshold changes; a newer request
  // makes an older answer stale, so a fast run of edits shows only the last one.
  useEffect(() => {
    if (!picture) return
    const seq = ++traceSeq.current
    const asked = { picture, widthMm: traceWidthMm, threshold: traceThreshold }
    const timer = setTimeout(() => {
      tracePicture(picture.bitmap, traceWidthMm, traceThreshold).then(
        (next) => { if (seq === traceSeq.current) setAnswer({ ...asked, trace: next, error: null }) },
        (err: unknown) => { if (seq === traceSeq.current) setAnswer({ ...asked, trace: null, error: err instanceof Error ? err.message : String(err) }) },
      )
    }, 150)
    return () => clearTimeout(timer)
  }, [picture, traceWidthMm, traceThreshold])

  const read = (name: string, kind: DrawingKind, text: string, keep: boolean): void => {
    const port = sketcherDocument()
    try {
      const result = importDrawingIntoSketch(text, kind, { keepOrigin: keep })
      if (result.entities.length === 0) {
        port?.notice(t('importEmpty', { file: name }), 'warning')
        setLoaded(null)
        return
      }
      setLoaded({ name, kind, text, result })
    } catch (err) {
      port?.notice(t('importFailed', { file: name, reason: err instanceof Error ? err.message : String(err) }), 'error')
      setLoaded(null)
    }
  }

  const choose = async (file: File): Promise<void> => {
    const kind = drawingKind(file.name)
    if (kind === null) {
      // Today's route says what it did with any other file.
      await sketcherTools.importFileIntoSketch(file, { keepOrigin, traceWidthMm, traceThreshold })
      return
    }
    setLoaded(null)
    setPicture(null)
    setAnswer(null)
    if (kind === 'picture') {
      try {
        setPicture({ name: file.name, bitmap: await decodePicture(file) })
      } catch (err) {
        sketcherDocument()?.notice(t('importFailed', { file: file.name, reason: err instanceof Error ? err.message : String(err) }), 'error')
      }
      return
    }
    if (kind === 'dxf') {
      try {
        assertDxfSizeWithinLimit(file.size)
      } catch (err) {
        sketcherDocument()?.notice(t('importFailed', { file: file.name, reason: err instanceof Error ? err.message : String(err) }), 'error')
        return
      }
    }
    read(file.name, kind, await file.text(), keepOrigin)
  }

  // review A-23: the file chosen before the card opened (Import into a sketch from the menu) reads at once
  useEffect(() => {
    const file = takePendingImport()
    if (file) void choose(file)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, [])

  const commitPicture = (): void => {
    if (!picture || !trace || tracing || trace.loops.length === 0) return
    // the same note today's import gives (toolController importFileIntoSketch), sizes to 0.01 mm
    const mm = (v: number) => Math.round(v * 100) / 100
    const note = `traced at ${mm(trace.widthMm)} x ${mm(trace.heightMm)} mm, threshold ${trace.threshold}; curves fit to line/arc segments`
    sketcherTools.appendTracedLoops(picture.name, trace.loops, note)
    closeCard()
  }

  const commit = (): void => {
    if (picture) { commitPicture(); return }
    const port = sketcherDocument()
    if (!port || !loaded) return
    const { result, name } = loaded
    port.ensureSketch()
    port.beginStep()
    port.append({ entities: result.entities, constraints: result.constraints }, [])
    port.notice(t('imported', {
      file: name, shapes: result.report.closedShapes, open: result.report.openChains, layers: result.layers.length,
    }))
    closeCard()
  }

  const report = loaded?.result.report
  const count = (n: number) => units.format('count', n, { withUnit: false })
  return (
    <div className="ui2-sketch-import" data-testid="sketch-import-card">
      <Section caption={t('file')} summary={loaded?.name ?? picture?.name ?? t('fileNone')}>
        <div className="ui2-sketch-import-row">
          <Button kind="momentary" form="text" emphasis="secondary" label={t('chooseFile')} testId="sketch-import-choose"
            onPress={() => fileRef.current?.click()} />
          <input ref={fileRef} type="file" className="ui2-sketch-import-file" accept={SKETCH_IMPORT_ACCEPT}
            data-testid="sketch-import-input" aria-label={t('chooseFile')}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void choose(file)
            }} />
        </div>
        <Toggle label={t('keepOrigin')} ariaLabel={t('keepOrigin')} on={keepOrigin} testId="sketch-import-keep-origin"
          onChange={(on) => {
            setKeepOrigin(on)
            if (loaded?.kind === 'dxf') read(loaded.name, loaded.kind, loaded.text, on)
          }} />
      </Section>
      <Section key={picture ? 'picture' : 'none'} caption={t('pictureSection')} defaultOpen={picture !== null} testId="sketch-import-picture"
        summary={t('pictureSummary', { width: units.formatLength(traceWidthMm, { trim: true }), threshold: count(traceThreshold) })}
        actions={Boolean(picture) && traceError ? <WarnSign tone="error" testId="sketch-import-trace-error" text={t('pictureTraceFailed', { reason: traceError })} /> : undefined}>
        <PropRow label={t('pictureWidth')}>
          <NumberField ariaLabel={t('pictureWidth')} quantity="length" value={traceWidthMm} min={1} testId="sketch-import-trace-width"
            onChange={(v) => { if (v !== null && v > 0) setTraceWidthMm(v) }} />
        </PropRow>
        <PropRow label={t('pictureThreshold')}>
          <NumberField ariaLabel={t('pictureThreshold')} quantity="count" value={traceThreshold} min={1} max={254} step={1}
            testId="sketch-import-trace-threshold"
            // P11-14 (owner 11-25): no shapes at this threshold is a warning on the threshold, the fix
            warning={Boolean(picture) && trace !== null && trace.loops.length === 0 ? t('pictureNoShapes', { threshold: count(trace.threshold) }) : undefined}
            onChange={(v) => { if (v !== null && v >= 1 && v <= 254) setTraceThreshold(Math.round(v)) }} />
        </PropRow>
        {picture && (
          <div className="ui2-sketch-import-picture" data-testid="sketch-import-picture-result" aria-busy={tracing}>
            {trace && trace.loops.length > 0 && <TracePreview trace={trace} label={t('picturePreview')} />}
            {tracing && !trace && <p className="ui2-sketch-import-note" data-testid="sketch-import-tracing">{t('pictureTracing')}</p>}
            {trace && trace.loops.length > 0 && (
              <>
                <PropRow label={t('pictureSize')}>
                  <span className="ui2-sketch-import-value" data-testid="sketch-import-picture-size">
                    {t('pictureSizeValue', { width: units.formatLength(trace.widthMm, { trim: true }), height: units.formatLength(trace.heightMm, { trim: true }) })}
                  </span>
                </PropRow>
                <PropRow label={t('pictureShapes')}><span className="ui2-sketch-import-value" data-testid="sketch-import-picture-shapes">{count(trace.shapes)}</span></PropRow>
                <PropRow label={t('pictureHoles')}><span className="ui2-sketch-import-value" data-testid="sketch-import-picture-holes">{count(trace.holes)}</span></PropRow>
              </>
            )}
          </div>
        )}
      </Section>
      {loaded && report && (
        <>
          <Section caption={t('resultSection')} testId="sketch-import-result"
            summary={t('layerShapes', { closed: count(report.closedShapes), open: count(report.openChains) })}>
            <PropRow label={t('closedShapes')}><span className="ui2-sketch-import-value" data-testid="sketch-import-closed">{count(report.closedShapes)}</span></PropRow>
            <PropRow label={t('openChains')}><span className="ui2-sketch-import-value" data-testid="sketch-import-open">{count(report.openChains)}</span></PropRow>
            <PropRow label={t('gapsClosed')}><span className="ui2-sketch-import-value" data-testid="sketch-import-gaps">{count(report.gapsClosed)}</span></PropRow>
            <PropRow label={t('overlapsMerged')}><span className="ui2-sketch-import-value" data-testid="sketch-import-merged">{count(report.overlapsMerged)}</span></PropRow>
            {loaded.kind === 'dxf' && (
              <PropRow label={t('drawingUnits')}><span className="ui2-sketch-import-value">{report.unitLabel}</span></PropRow>
            )}
            <PropRow label={t('notImported')}>
              <span className="ui2-sketch-import-value" data-testid="sketch-import-skipped">
                {report.skipped.length === 0 ? t('nothingLeftOut') : report.skipped.map(s => `${s.type} × ${count(s.count)}`).join(', ')}
              </span>
            </PropRow>
          </Section>
          <Section caption={t('layersSection')} summary={t('layersSummary', { count: loaded.result.layers.length })} testId="sketch-import-layers">
            {loaded.result.layers.map(layer => (
              <PropRow key={layer.name} label={layer.name} testId={`sketch-import-layer-${layer.name}`}>
                <span className="ui2-sketch-import-value">{t('layerShapes', { closed: count(layer.closedShapes), open: count(layer.openChains) })}</span>
              </PropRow>
            ))}
          </Section>
        </>
      )}
      <div className="ui2-sketch-import-actions">
        <Button kind="momentary" form="text" emphasis="ghost" label={t('cancel')} testId="sketch-import-cancel" onPress={closeCard} />
        {/* Import appears once a drawing is read or a picture traced: there is nothing to refuse before that. */}
        {(loaded || (picture && trace && trace.loops.length > 0)) && (
          <Button kind="momentary" form="text" emphasis="primary" label={t('importAction')} testId="sketch-import-commit" onPress={commit}
            availability={picture && tracing ? { ready: false, reason: `${AREA}:pictureTracing` as MessageKey } : READY} />
        )}
      </div>
    </div>
  )
}
