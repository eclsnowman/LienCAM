import { Fragment, type ReactElement } from 'react'
import { PropRow, Section, Tooltip } from '../../../components/kit'
import { useText } from '../../../i18n'
import type { MachineDefinitionPanelState } from '../../../components/machine/definition/useMachineDefinitionPanel'
import { readSegmentMerging, SEGMENT_MERGING_FIELDS } from '../../../lib/machine/segmentMerging'
import { useCamStore } from '../../../store'
import { fmtMachineLength, unitLabel } from '../../../lib/ui/unitFormat'
import { ControllerHelp } from './ControllerHelp'

export type SegmentMergingSectionProps = Pick<MachineDefinitionPanelState, 'draft' | 'unsent'>
  & Partial<Pick<MachineDefinitionPanelState, 'bridgeHello' | 'editsConnectedMachine' | 'connectionPhase'>>

/** Numbers with units read in mono, the words around them in the interface font (UI-DESIGN-RULES section 3). */
function monoNumbers(text: string) {
  return text.split(/(-?\d[\d.,]*\s?(?:mm|in))/).map((part, i) => (i % 2 === 1 ? <span key={i} className="ui2-machine-mono">{part}</span> : <Fragment key={i}>{part}</Fragment>))
}

function withTip(tip: string | undefined, child: ReactElement) {
  return tip ? <Tooltip text={tip}>{child}</Tooltip> : child
}

/** Read-only comparison. The imported lengths remain stored as imported. */
export function SegmentMergingSection({ draft, unsent, bridgeHello, editsConnectedMachine, connectionPhase }: SegmentMergingSectionProps) {
  const t = useText('ui2-machine-areas.wo3390')
  const units = useCamStore(s => s.appSettings.displayUnits)
  // P5-8: presentation only; preserve the imported text, including absent or unparseable values.
  const length = (raw: string | number | null | undefined) => {
    const value = raw == null || String(raw).trim() === '' ? NaN : Number(raw)
    return Number.isFinite(value) ? fmtMachineLength(value, units) : raw ?? '-'
  }
  if (draft.controller !== 'uccnc') return null
  const connected = editsConnectedMachine && connectionPhase === 'connected' && bridgeHello != null
  const sample = connected ? readSegmentMerging(bridgeHello?.segmentMerging) : undefined
  // The board's read error, or the time it was sampled, on the kit tooltip (no native title).
  const tip = sample?.error ?? sample?.sampledAt ?? undefined
  return (
    <Section testId="machine-segment-merging" caption={t('segmentMerging')} summary={t(sample?.ok ? 'segmentRead' : connected ? 'segmentNotRead' : 'segmentNotConnected')} actions={<ControllerHelp text={t('segmentMergingSummary')} />}>
      {SEGMENT_MERGING_FIELDS.map(([key, field]) => (
        <PropRow key={key} label={t(field === 'maxLinearUnificationLength' ? 'segmentMergeLength' : 'segmentAddLength')}>
          {withTip(tip, (
            <span data-testid={`machine-segment-merging-${field}`} tabIndex={tip ? 0 : undefined}>
              {monoNumbers(sample?.ok ? t('segmentBoardValue', { value: length(sample[field]), unit: unitLabel(units) }) : t(connected ? 'segmentNotRead' : 'segmentNotConnected'))}
              {'; '}{monoNumbers(t('segmentStoredValue', { value: length(unsent.read(`Generalsettings.${key}`)), unit: unitLabel(units) }))}
            </span>
          ))}
        </PropRow>
      ))}
    </Section>
  )
}
