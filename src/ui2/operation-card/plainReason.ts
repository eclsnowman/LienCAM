// M3 B11: why Create is not ready yet, in the card's own words. The readiness decision is the
// dialog's (operationAuthoringDecision), and its words name the dialog's tabs and its height
// engine ("Go to the Tool tab", "Smart Height has not resolved"). The card has no tabs: it names
// the section to look at instead. A reason the card has no plain words for is shown as it is.
import { textFor } from '../../i18n'
import { resolveMessage, type MessageKey } from '../../notices'

const dialog = textFor('cam-operations-new-operation')
const operator = textFor('console-and-operator-messages')
const card = (key: string) => resolveMessage(`ui2-operation-card.wo3295:reason.${key}` as MessageKey)

/** The dialog's reason, by its catalogue key, and the card's words for it. */
const PLAIN: readonly (readonly [dialogKey: string, cardKey: string])[] = [
  ['NewOperationModalBody.Go_to_the_Tool_tab_and_select_a_tool', 'tool'],
  ['NewOperationModalBody.Go_to_the_Geometry_tab_and_select_a_3D', 'part'],
  ['NewOperationModalBody.Go_to_the_Geometry_tab_and_select_a_3D_2', 'part'],
  ['NewOperationModalBody.No_loops_are_selected_to_machine_Pick_at_least', 'loops'],
  ['NewOperationModalBody.No_closed_profiles_to_machine', 'closed'],
  ['NewOperationModalBody.Height_preflight_running', 'working'],
  ['NewOperationModalBody.Height_preflight_not_resolved', 'geometry'],
  ['NewOperationModalBody.Smart_geometry_bound_roughing_requires_one_selected_boundary_geometry', 'geometry'],
  ['NewOperationModalBody.Smart_geometry_bound_roughing_under_All_Parts_needs_a', 'onePart'],
  ['NewOperationModalBody.Smart_stock_roughing_requires_one_proven_stock_assigned_to', 'stock'],
  ['NewOperationModalBody.Review_height_authority', 'heights'],
  ['NewOperationModalBody.Enter_the_explicit_Engrave_depth_on_the_Heights_tab', 'engraveDepth'],
]

/** The start of the dialog's "Select one geometry and loop to resolve <what>." refusal, whatever
 *  it names (the words before its placeholder, in the operator's language). */
const pickOnePrefix = () =>
  String(dialog('NewOperationModalBody.Select_one_geometry_and_loop_to_resolve_its' as never, { p1: '\u0000' })).split('\u0000')[0]

/** M3 B11 (new-user audit): the stock-roughing engine's refusal ("Planar stock roughing refused
 *  target evidence (<code>): <detail>"), by its catalogue words, and its refusal code. */
export function stockRoughRefusalCode(message: string | undefined): string | undefined {
  if (!message) return undefined
  const words = String(operator('index156' as never, { value1: '\u0000', value2: '\u0001' }))
  const before = words.slice(0, words.indexOf('\u0000'))
  const between = words.slice(words.indexOf('\u0000') + 1, words.indexOf('\u0001'))
  if (!message.startsWith(before)) return undefined
  const rest = message.slice(before.length)
  const end = rest.indexOf(between)
  return end > 0 ? rest.slice(0, end) : undefined
}

/** The refusal for a part with no one flat floor all around it (a block whose pocket sits lower):
 *  the whole-part rough (Adaptive rough, Clear all stock) clears it. */
export const isNoDeckRefusal = (message: string | undefined) => stockRoughRefusalCode(message) === 'incomplete_target_evidence'

export function plainReason(message: string | undefined): string | undefined {
  if (!message) return message
  // the engine's own refusal, said in the card's words with what works instead (it is not changed)
  if (isNoDeckRefusal(message)) return card('noDeck')
  for (const [dialogKey, cardKey] of PLAIN) {
    if (message === dialog(dialogKey as never)) return card(cardKey)
  }
  if (message.startsWith(pickOnePrefix())) return card('geometry')
  // audit round 3: the height engine's own "Drill Smart Height requires at least one selected loop."
  // review C-13: the engines' own refusals, said as what to do (the engines are not changed)
  if (/(Smart Height|detected-feature mode) requires (at least one selected( closed)?( edge)? (loop|path)|at least one closed outline|selected geometry|target geometry)\.$/.test(message)) return card('geometry')
  if (/^Pocket: island clearance is too narrow/.test(message)) return card('narrowGap')
  if (/^Bore: .* is not round enough/.test(message)) return card('roundHoles')
  return message
}
