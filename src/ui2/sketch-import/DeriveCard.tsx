// WO-3309: the Derive card. Slice to 2D loops runs today's slice of an STL part or today's exact
// section of a STEP part (pick the height in the view, then where the loops go; they land as a
// projected 2D layer of the part). Project edges arms the sketch's Project tool, which brings
// those loops, other layers' loops or model edges into the open sketch.
import { useMemo, useState } from 'react'
import { Button, PropRow, Section, Select } from '../../components/kit'
import { textFor, useText } from '../../i18n'
import { deriveStepSection, deriveStlSlice, type DerivePort } from '../../lib/sketch/import/derive'
import { sketcherTools } from '../../lib/sketch/sketcher'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import { closeCard } from './cards'
import { deriveViewport } from './viewport'

const DEFAULT_TOLERANCE_MM = 0.02

function derivable(geo: ImportedGeometry): boolean {
  return geo.format === 'stl' || geo.format === 'step'
}

/** The app side of a derive: the store's projection layer and today's words for its name. */
function derivePort(done: () => void): DerivePort {
  const shellText = textFor('app-shell-settings-menus')
  const geoOf = (id: string) => useCamStore.getState().project.geometry.find(g => g.id === id)
  return {
    viewport: deriveViewport(),
    tolerance: id => geoOf(id)?.projectionTolerance ?? useCamStore.getState().appSettings.projectionToleranceDefault ?? DEFAULT_TOLERANCE_MM,
    layers: id => geoOf(id)?.layers2d ?? [],
    append: (id, loops, layer) => useCamStore.getState().appendGeometryProjection(id, loops, layer),
    layerName: (kind, n) => kind === 'stl' ? shellText('DesignTree.sTLProjection', { value: n }) : shellText('DesignTree.section2', { value: n }),
    sectionUnavailable: id => useCamStore.getState().setBrepImportError(
      shellText('DesignTree.couldNotBeSlicedPartGeometryNotAvailable', { name: geoOf(id)?.name ?? id })),
    done,
  }
}

export function SketchDeriveCard() {
  const t = useText('ui2-sketch-import.wo3309')
  const geometry = useCamStore(s => s.project.geometry)
  const selectedId = useCamStore(s => s.viewer.selectedGeometryId)
  const parts = useMemo(() => geometry.filter(derivable), [geometry])
  const [picked, setPicked] = useState<string | null>(null)
  const part = parts.find(p => p.id === picked) ?? parts.find(p => p.id === selectedId) ?? parts[0]

  const slice = (): void => {
    if (!part) return
    // A second press while the view is picking starts the pick again, as today's tree buttons do
    // (the view may be left with Escape, which never calls back).
    const port = derivePort(() => {})
    if (part.format === 'stl') deriveStlSlice(port, part.id)
    else deriveStepSection(port, part.id)
  }

  const project = (): void => {
    sketcherTools.armTool('project')
    closeCard()
  }

  return (
    <div className="ui2-sketch-import" data-testid="sketch-derive-card">
      <Section caption={t('sliceSection')} summary={part?.name ?? ''}>
        {part ? (
          <>
            <PropRow label={t('part')}>
              <Select ariaLabel={t('part')} value={part.id} testId="sketch-derive-part"
                options={parts.map(p => ({ value: p.id, label: p.name }))} onChange={(id) => setPicked(id)} />
            </PropRow>
            <div className="ui2-sketch-import-row">
              <Button kind="momentary" form="text" emphasis="secondary" label={t('slice')} testId="sketch-derive-slice"
                hint={t('sliceHint')} onPress={slice} />
            </div>
          </>
        ) : (
          <p className="ui2-sketch-import-note" data-testid="sketch-derive-no-parts" data-tooltip={t('noParts')}>{t('noPartsShort')}</p>
        )}
      </Section>
      <Section caption={t('projectSection')}>
        <div className="ui2-sketch-import-row">
          <Button kind="momentary" form="text" emphasis="secondary" label={t('project')} testId="sketch-derive-project" hint={t('projectHint')} onPress={project} />
        </div>
      </Section>
      <div className="ui2-sketch-import-actions">
        <Button kind="momentary" form="text" emphasis="ghost" label={t('close')} testId="sketch-derive-close" onPress={closeCard} />
      </div>
    </div>
  )
}
