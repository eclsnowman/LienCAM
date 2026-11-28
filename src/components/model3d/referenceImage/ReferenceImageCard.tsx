// The reference image's settings in the New UI's Properties card as one kit card, the way Form and
// Relief draw there (sections with summaries; a row is a label and one kit control, the unit inside
// the field). The old page and the CAM sketch keep ReferenceImagePanel's own palette.
import { useState, type ReactElement } from 'react'
import { Button, Card, NumberField, PropRow, Section, TextField, Toggle } from '../../kit'
import { useText } from '../../../i18n'
import type { ReferenceImagePayload } from '../../../referenceImage/referenceImage'
import { trimmedPlaces, trimmedText } from '../cardNumbers'

export interface ReferenceImageCardProps {
  readonly payload: ReferenceImagePayload
  onPlace(patch: Partial<ReferenceImagePayload>): void
  onOpacity(value: number): void
  onRename(name: string): void
  onCalibrate(): void
  onToggleLock(): void
  onClose(): void
  /** Put the picture on another plane or flat face, picked in the view. */
  onMove?(): void
}

/** A new width, with the height that keeps the picture's proportions; the center stays put. */
export function sizedToWidth(payload: { readonly image: Pick<ReferenceImagePayload['image'], 'widthPx' | 'heightPx'> }, widthMm: number): Pick<ReferenceImagePayload, 'widthMm' | 'heightMm'> {
  return { widthMm, heightMm: widthMm * payload.image.heightPx / payload.image.widthPx }
}

const LOCKED = { ready: false, reason: 'sketch-and-model-workbench:ReferenceImageCard.lockedHint' } as const

export function ReferenceImageCard({ payload, onPlace, onOpacity, onRename, onCalibrate, onToggleLock, onClose, onMove }: ReferenceImageCardProps): ReactElement {
  const t = useText('sketch-and-model-workbench')
  const p = (key: string, vars?: Record<string, string | number>) => String(t(`ReferenceImagePanel.${key}` as never, vars as never))
  const c = (key: string, vars?: Record<string, string | number>) => String(t(`ReferenceImageCard.${key}` as never, vars as never))
  // the name commits on Enter or leaving the field (one undo step), as the palette's did
  const [draft, setDraft] = useState<string | null>(null)
  const commitName = () => {
    if (draft === null) return
    onRename(draft.trim() || payload.image.fileName)
    setDraft(null)
  }
  const x = payload.center?.x ?? 0
  const y = payload.center?.y ?? 0
  const angle = payload.angleDeg ?? 0
  const opacity = Math.round(payload.opacity * 100)
  const flips = [payload.flipHorizontal ? c('flippedH') : null, payload.flipVertical ? c('flippedV') : null].filter(Boolean).join(', ')
  return (
    <Card testId="reference-image-palette" icon="ref-image" title={p('referenceImage', { name: String(payload.name) })}
      onClose={onClose} closeLabel={p('closeReferenceImage')}>
      <div className="ui2-model-card-sections reference-image-card">
        <Section caption={c('picture')} summary={c('pictureSummary', { opacity })} testId="reference-image-group-picture">
          <PropRow label={p('name')}>
            <span className="ref-image-name" onBlur={commitName}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitName() } else if (e.key === 'Escape') setDraft(null) }}>
              <TextField testId="reference-image-name" ariaLabel={p('referenceImageName')} value={draft ?? String(payload.name)} onChange={setDraft} />
            </span>
          </PropRow>
          <PropRow label={p('opacity')}>
            <NumberField testId="reference-image-opacity" quantity="percent" ariaLabel={p('pictureOpacity0To100')} value={opacity}
              min={0} max={100} step={5} precision={0} onChange={(n) => n !== null && onOpacity(n / 100)} />
          </PropRow>
        </Section>
        <Section caption={c('place')} testId="reference-image-group-place"
          summary={[`X ${trimmedText('length', x, 2)}`, `Y ${trimmedText('length', y, 2)}`, trimmedText('angle', angle, 1), flips].filter(Boolean).join(' · ')}>
          <PropRow label="X">
            <NumberField testId="reference-image-x" quantity="length" ariaLabel="X" value={x} step={1} precision={trimmedPlaces('length', x, 3)}
              onChange={(n) => n !== null && onPlace({ center: { x: n, y } })} />
          </PropRow>
          <PropRow label="Y">
            <NumberField testId="reference-image-y" quantity="length" ariaLabel="Y" value={y} step={1} precision={trimmedPlaces('length', y, 3)}
              onChange={(n) => n !== null && onPlace({ center: { x, y: n } })} />
          </PropRow>
          <PropRow label={p('angle')}>
            <NumberField testId="reference-image-angle" quantity="angle" ariaLabel={p('angle')} value={angle} step={15} precision={trimmedPlaces('angle', angle, 2)}
              onChange={(n) => n !== null && onPlace({ angleDeg: n })} />
          </PropRow>
          <div className="ui2-model-toggles">
            <Toggle testId="reference-image-flip-horizontal" ariaLabel={p('flipHorizontal')} label={p('flipHorizontal')} on={payload.flipHorizontal === true}
              onChange={() => onPlace({ flipHorizontal: !payload.flipHorizontal })} />
            <Toggle testId="reference-image-flip-vertical" ariaLabel={p('flipVertical')} label={p('flipVertical')} on={payload.flipVertical === true}
              onChange={() => onPlace({ flipVertical: !payload.flipVertical })} />
          </div>
          {onMove && <Button kind="momentary" form="text" emphasis="secondary" testId="reference-image-move" label={c('move')}
            hint={c('moveHint')} onPress={onMove} />}
        </Section>
        <Section caption={c('size')} testId="reference-image-group-size"
          summary={[`${trimmedText('length', payload.widthMm, 2)} × ${trimmedText('length', payload.heightMm, 2)}`, payload.scaleLocked ? c('locked') : null].filter(Boolean).join(' · ')}>
          <PropRow label={p('width')}>
            {/* Owner 11-05: the width is typed; the height follows the picture's own proportions */}
            <NumberField testId="reference-image-width" quantity="length" ariaLabel={p('width')} value={payload.widthMm} min={0.001}
              precision={trimmedPlaces('length', payload.widthMm, 3)} availability={payload.scaleLocked ? LOCKED : undefined}
              onChange={(n) => { if (n !== null && n > 0) onPlace(sizedToWidth(payload, n)) }} />
            <Button kind="momentary" form="text" emphasis="secondary" testId="reference-image-calibrate" label={p('calibrate')}
              hint={c('calibrateHint')} availability={payload.scaleLocked ? LOCKED : undefined} onPress={onCalibrate} />
          </PropRow>
          <div className="ui2-model-toggles">
            <Toggle testId="reference-image-lock-scale" ariaLabel={p('lockScale')} label={p('lockScale')} on={payload.scaleLocked === true} onChange={onToggleLock} />
          </div>
        </Section>
      </div>
    </Card>
  )
}
