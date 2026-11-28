// WO-3309: the Export card. Export DXF, Export SVG and Print run today's sketch actions with the
// sketch's own name; the print choices are today's (paper, orientation, scale).
import { useState } from 'react'
import { Button, PropRow, Section, Segmented, Select } from '../../components/kit'
import { useText } from '../../i18n'
import { DEFAULT_PRINT_OPTIONS, PRINT_PAPERS, type SketchPrintOptions } from '../../lib/sketch/printDrawing'
import { sketcherTools } from '../../lib/sketch/sketcher'
import { useCamStore } from '../../store'
import { closeCard } from './cards'

// Kept for the session, as today's window keeps them between openings.
let rememberedPrint: SketchPrintOptions = DEFAULT_PRINT_OPTIONS

export function SketchExportCard() {
  const t = useText('ui2-sketch-import.wo3309')
  const fallbackName = t('sketchName')
  // The sketch's name is its layer's name, as the shipped toolbox names the file.
  const sketchName = useCamStore(s => {
    const sketch = s.activeSketch
    return s.project.geometry
      .filter(g => !sketch?.ownerGeometryId || g.id === sketch.ownerGeometryId)
      .flatMap(g => g.layers2d ?? []).find(l => l.id === sketch?.currentLayerId)?.name
  }) ?? fallbackName
  const [print, setPrintState] = useState<SketchPrintOptions>(rememberedPrint)
  const setPrint = (next: SketchPrintOptions) => { rememberedPrint = next; setPrintState(next) }

  return (
    <div className="ui2-sketch-import" data-testid="sketch-export-card">
      <Section caption={t('fileSection')} summary={sketchName}>
        <div className="ui2-sketch-import-row">
          <Button kind="momentary" form="text" emphasis="secondary" label={t('exportDxf')} testId="sketch-export-dxf"
            onPress={() => { void sketcherTools.exportSketchDxf(sketchName) }} />
          <Button kind="momentary" form="text" emphasis="secondary" label={t('exportSvg')} testId="sketch-export-svg"
            onPress={() => { void sketcherTools.exportSketchSvg(sketchName) }} />
        </div>
      </Section>
      <Section caption={t('printSection')} summary={`${print.paper}, ${print.orientation === 'portrait' ? t('portrait') : t('landscape')}`}>
        <PropRow label={t('paper')}>
          <Select ariaLabel={t('paper')} value={print.paper} testId="sketch-export-paper"
            options={(Object.keys(PRINT_PAPERS) as SketchPrintOptions['paper'][]).map(p => ({ value: p, label: p }))}
            onChange={(paper) => setPrint({ ...print, paper })} />
        </PropRow>
        <PropRow label={t('orientation')}>
          <Segmented ariaLabel={t('orientation')} value={print.orientation} testId="sketch-export-orientation"
            options={[{ value: 'portrait', label: t('portrait') }, { value: 'landscape', label: t('landscape') }]}
            onChange={(orientation) => setPrint({ ...print, orientation })} />
        </PropRow>
        <PropRow label={t('scale')}>
          <Segmented ariaLabel={t('scale')} value={print.scale} testId="sketch-export-scale"
            options={[{ value: 'actual', label: t('actualSize') }, { value: 'fit', label: t('fitToPage') }]}
            onChange={(scale) => setPrint({ ...print, scale })} />
        </PropRow>
        <div className="ui2-sketch-import-row">
          <Button kind="momentary" form="text" emphasis="secondary" label={t('print')} testId="sketch-export-print"
            onPress={() => sketcherTools.printSketch(sketchName, print)} />
        </div>
      </Section>
      <div className="ui2-sketch-import-actions">
        <Button kind="momentary" form="text" emphasis="ghost" label={t('close')} testId="sketch-export-close" onPress={closeCard} />
      </div>
    </div>
  )
}
