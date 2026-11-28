// WO-3309: the Fit arcs card. Fit arcs and merge lines, as a card with before and after and Apply,
// on either the open sketch (its plain lines and arcs, one undo step through the document) or a
// part's 2D layer (today's Setup tree layer optimiser and its Before/After view preview).
import { useEffect, useMemo, useState } from 'react'
import { Button, PropRow, Section, Segmented, Select } from '../../components/kit'
import { useText } from '../../i18n'
import { fitArcsProposal, type FitArcsProposal } from '../../lib/sketch/import'
import { fitSketchLinesAndArcs } from '../../lib/sketch/import/fitSketch'
import { sketcherDocument } from '../../lib/sketch/sketcher'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import type { ImportedGeometry, Layer2D, Loop2D, ProjectionPlane } from '../../types'
import { closeCard } from './cards'
import { optimizationPreview } from './viewport'

const DEFAULT_TOLERANCE_MM = 0.02
const SKETCH = 'sketch'

interface LayerChoice {
  readonly key: string
  readonly geo: ImportedGeometry
  readonly layer: Layer2D
}

/** Every 2D layer that has loops, part by part, as `<part id>:<layer id>`. */
function layerChoices(geometry: readonly ImportedGeometry[]): LayerChoice[] {
  const out: LayerChoice[] = []
  for (const geo of geometry) {
    if (!geo.loops?.length) continue
    for (const layer of geo.layers2d ?? []) {
      if (geo.loops.some(l => l.layerId === layer.id)) out.push({ key: `${geo.id}:${layer.id}`, geo, layer })
    }
  }
  return out
}

type Pending =
  | { readonly source: 'sketch'; readonly fit: FitArcsProposal; apply(): void }
  | { readonly source: 'layer'; readonly fit: FitArcsProposal; readonly geoId: string; readonly before: Loop2D[]; readonly plane?: ProjectionPlane; apply(): void }

export function SketchFitArcsCard() {
  const t = useText('ui2-sketch-import.wo3309')
  const geometry = useCamStore(s => s.project.geometry)
  const sketch = useCamStore(s => s.activeSketch)
  const defaultTolerance = useCamStore(s => s.appSettings.projectionToleranceDefault) ?? DEFAULT_TOLERANCE_MM
  const setGeometryLoops = useCamStore(s => s.setGeometryLoops)
  const layers = useMemo(() => layerChoices(geometry), [geometry])
  const sketchFit = useMemo(() => sketch ? fitSketchLinesAndArcs(sketch, defaultTolerance) : null, [sketch, defaultTolerance])
  const [picked, setPicked] = useState<string | null>(null)
  const [show, setShow] = useState<'before' | 'after'>('after')

  const keys = [...(sketchFit ? [SKETCH] : []), ...layers.map(c => c.key)]
  const key = picked !== null && keys.includes(picked) ? picked : keys[0]
  const layer = layers.find(c => c.key === key)
  const tolerance = layer ? layer.geo.projectionTolerance ?? defaultTolerance : defaultTolerance

  // The React Compiler memoizes this per key, layer and tolerance.
  const pending = ((): Pending | null => {
    if (key === SKETCH && sketchFit) {
      return {
        source: 'sketch', fit: sketchFit.fit,
        apply: () => {
          const port = sketcherDocument()
          if (!port) return
          port.beginStep()
          port.replace(sketchFit.apply(), { clearSelection: true })
        },
      }
    }
    if (!layer) return null
    const before = layer.geo.loops!.filter(l => l.layerId === layer.layer.id)
    const other = layer.geo.loops!.filter(l => l.layerId !== layer.layer.id)
    const fit = fitArcsProposal(before, tolerance)
    const all = layer.geo.layers2d ?? []
    return {
      source: 'layer', fit, geoId: layer.geo.id, before, plane: layer.layer.projectionPlane,
      apply: () => setGeometryLoops(layer.geo.id, [...other, ...fit.proposed], [...all]),
    }
  })()

  // A layer's loops are previewed in the view one set at a time, as today's dialog does; the
  // preview goes when the card does. The open sketch is already drawn in the view.
  useEffect(() => {
    const vp = optimizationPreview()
    if (pending?.source !== 'layer') { vp?.hideOptimizationPreview?.(); return }
    vp?.showOptimizationPreview?.(pending.geoId, show === 'before' ? pending.before : [], show === 'after' ? pending.fit.proposed : [], pending.plane)
  }, [pending, show])
  useEffect(() => () => { optimizationPreview()?.hideOptimizationPreview?.() }, [])

  const apply = (): void => {
    if (!pending) return
    optimizationPreview()?.hideOptimizationPreview?.()
    pending.apply()
    closeCard()
  }

  const count = (n: number) => units.format('count', n, { withUnit: false })
  const pieces = (p: { lines: number; arcs: number }) => t('pieces', { lines: count(p.lines), arcs: count(p.arcs) })
  const label = (k: string) => k === SKETCH ? t('openSketch') : (() => { const c = layers.find(l => l.key === k)!; return `${c.geo.name} / ${c.layer.name}` })()
  return (
    <div className="ui2-sketch-import" data-testid="sketch-fit-arcs-card">
      {!pending || key === undefined ? (
        <p className="ui2-sketch-import-note" data-testid="sketch-fit-arcs-empty">{t('noLayers')}</p>
      ) : (
        <>
          <Section caption={t('layer')} summary={label(key)}>
            <PropRow label={t('layer')}>
              <Select ariaLabel={t('layer')} value={key} testId="sketch-fit-arcs-layer"
                options={keys.map(k => ({ value: k, label: label(k) }))}
                onChange={(k) => setPicked(k)} />
            </PropRow>
            <PropRow label={t('tolerance')}>
              <span className="ui2-sketch-import-value">{units.formatLength(tolerance, { trim: true })}</span>
            </PropRow>
          </Section>
          <Section caption={t('preview')} summary={pieces(pending.fit.after)}>
            {pending.source === 'layer' && (
              <PropRow label={t('preview')}>
                <Segmented ariaLabel={t('preview')} value={show} testId="sketch-fit-arcs-show"
                  options={[{ value: 'before', label: t('before') }, { value: 'after', label: t('after') }]}
                  onChange={(v) => setShow(v)} />
              </PropRow>
            )}
            <PropRow label={t('before')}><span className="ui2-sketch-import-value" data-testid="sketch-fit-arcs-before">{pieces(pending.fit.before)}</span></PropRow>
            <PropRow label={t('after')}><span className="ui2-sketch-import-value" data-testid="sketch-fit-arcs-after">{pieces(pending.fit.after)}</span></PropRow>
          </Section>
        </>
      )}
      <div className="ui2-sketch-import-actions">
        <Button kind="momentary" form="text" emphasis="ghost" label={t('cancel')} testId="sketch-fit-arcs-cancel"
          onPress={() => { optimizationPreview()?.hideOptimizationPreview?.(); closeCard() }} />
        {pending && <Button kind="momentary" form="text" emphasis="primary" label={t('apply')} testId="sketch-fit-arcs-apply" onPress={apply} />}
      </div>
    </div>
  )
}
