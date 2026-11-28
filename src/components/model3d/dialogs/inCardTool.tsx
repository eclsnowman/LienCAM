// One Finish (the owner 11-05), the tool-card batch: under the New UI a tool's own panel (DialogShell,
// and the Draft and Defeature command cards) is drawn in the Properties card, not floating over the
// view, the ribbon or the Properties header. Its fields, then its one Cancel and its one Finish in the
// card's footer; the card's X cancels too, and Esc still cancels (the tool's own key handler). A tool
// whose card stands in (the runtime's feature card, runningCard.ts) is not drawn at all, so there is
// never a second set. The old page draws every panel as before.
import { useContext, useEffect, type ReactElement, type ReactNode, type Ref } from 'react'
import { Card, FieldHelp, SlotFill } from '../../kit'
import { useText } from '../../../i18n'
import type { Availability } from '../../../commands/types'
import type { MessageKey } from '../../../notices/types'
import { InModeCard, MODE_SLOT_ID, ModeCardHostContext, setCardPanel } from '../runtime/modeSlot'
import { CardHostContext, useRunningCard } from '../runtime/runningCard'
import './inCardTool.css'

/** True when this tool's panel goes in the Properties card: under the New UI, and the feature card
 *  is not standing in for it (it publishes no card, or shows a refusal the card cannot carry). */
export function useToolInCard(): boolean {
  const host = useContext(ModeCardHostContext)
  const kind = useContext(CardHostContext)
  const card = useRunningCard()
  const standsIn = card !== null && card.kind === kind && card.needsDialog !== true
  return host && !standsIn
}

const NOT_READY: MessageKey = 'sketch-and-model-workbench:DialogShell.notReady'

export interface InCardToolProps {
  readonly title: string
  readonly testId: string
  readonly cancelLabel: string
  readonly closeLabel: string
  onCancel(): void
  onApply(): void
  /** Apply cannot run now; the why when the tool names one (rule 11), else the card's own line. */
  readonly applyDisabled?: boolean
  readonly applyBlocked?: MessageKey
  readonly cancelDisabled?: boolean
  /** The fields' box (a tool's Enter-applies and focus checks look inside it). */
  readonly bodyRef?: Ref<HTMLDivElement>
  /** How to use the tool, on the "?" in the card's header (the clean-UI rule: explanations go on
   *  hover or Help, never always on screen). */
  readonly help?: string
  readonly children: ReactNode
}

/** The tool's panel as the Properties card (one Cancel, one Apply). */
export function InCardTool(p: InCardToolProps): ReactElement {
  // the Properties card hands its slot to the open tool while it is drawn
  useEffect(() => {
    setCardPanel('tool')
    return () => setCardPanel(null)
  }, [])
  const card = useRunningCard()
  // one Finish (the owner 11-05): the accent button is the part editor's Finish, in one catalogue place
  const wb = useText('sketch-and-model-workbench')
  const finish = wb('SketchChrome.finish')
  const helpLabel = wb('FormCard.helpOn', { label: p.title })
  const why = p.applyBlocked ?? card?.applyBlocked ?? NOT_READY
  const blocked: Availability | undefined = p.applyDisabled === true ? { ready: false, reason: why } : undefined
  const busy: Availability | undefined = p.cancelDisabled === true ? { ready: false, reason: 'sketch-and-model-workbench:DialogShell.applying' } : undefined
  return (
    <SlotFill slotId={MODE_SLOT_ID}>
      <InModeCard>
        <Card
          testId={p.testId}
          title={p.title}
          onClose={p.onCancel}
          closeLabel={p.closeLabel}
          headerTools={p.help === undefined ? undefined : <FieldHelp testId="tool-card-help" text={p.help} label={helpLabel} />}
          footer={{
            cancel: { label: p.cancelLabel, onPress: p.onCancel, availability: busy },
            primary: { label: finish, onPress: p.onApply, availability: blocked },
          }}
        >
          <div ref={p.bodyRef} className="ui2-tool-card-body" data-testid="tool-card-body">{p.children}</div>
        </Card>
      </InModeCard>
    </SlotFill>
  )
}
