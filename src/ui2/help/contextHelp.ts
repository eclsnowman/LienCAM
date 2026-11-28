// M3 Help (H1): what Help opens on when you ask from where you are (F1, or the Help menu's first
// row). The most specific thing in front of you wins: an open window or dialog, then the operation
// being edited, then the Properties card the workspace shows, then the workspace itself. Every
// answer comes from the one help-topic map (src/help/topicMap.ts) or the topics' own context keys.
import { HELP_INDEX } from '../../help/index-data'
import { helpFor, type HelpKey, type HelpRef } from '../../help/topicMap'
import { openHelpTopic } from '../../help/helpOpen'
import { useCamStore } from '../../store'
import type { WorkspaceRegistry } from '../registry/types'
import { workspaceIdFor } from '../shell/workspaces'

type CamState = ReturnType<typeof useCamStore.getState>

/** The first topic that names this context key (the topics' own `contextKeys`). */
function topicWithKey(key: string): HelpRef | undefined {
  const entry = HELP_INDEX.find(e => e.contextKeys.includes(key))
  return entry === undefined ? undefined : { topic: entry.id }
}

function mapped(key: HelpKey, ownOnly: boolean): HelpRef | undefined {
  const ref = helpFor(key)
  if (ref === undefined || (ownOnly && ref.fallback)) return undefined
  return ref.anchor === undefined ? { topic: ref.topic } : { topic: ref.topic, anchor: ref.anchor }
}

function activeOperationType(s: CamState): string | undefined {
  const id = s.project.activeOperationId
  if (id === null) return undefined
  for (const setup of s.project.setups) {
    const op = setup.operations.find(o => o.id === id)
    if (op !== undefined) return op.type
  }
  return undefined
}

/** The Help section for what is in front of the operator now. */
export function contextHelp(registry: WorkspaceRegistry, s: CamState = useCamStore.getState()): HelpRef {
  const workspace = workspaceIdFor(s.workspace, s.viewer.mode)
  // an open window or dialog over the workspace
  if (s.activeModal !== null && s.activeModal !== 'help') {
    const ref = topicWithKey(`modal:${s.activeModal}`)
    if (ref !== undefined) return ref
  }
  const card = registry.propertiesCards(workspace).find(c => c.matches(s))
  // the operation card: the operation's own topic
  if (card !== undefined && card.id.startsWith('operation-card.')) {
    const type = activeOperationType(s)
    const ref = type === undefined ? undefined : topicWithKey(`selection:operation:${type}`)
    if (ref !== undefined) return ref
  }
  const cardRef = card === undefined ? undefined : mapped(`card:${card.id}`, true)
  return cardRef ?? mapped(`workspace:${workspace}`, false) ?? { topic: 'ui-tour' }
}

/** Opens Help at the section for what is in front of the operator (F1). */
export function openContextHelp(registry: WorkspaceRegistry): void {
  const ref = contextHelp(registry)
  openHelpTopic(ref.topic, ref.anchor ?? null)
}

/** The title of a topic, in the operator's language (the Help menu's "Help: …" row). */
export function topicTitle(topic: string): string {
  return HELP_INDEX.find(e => e.id === topic)?.title ?? topic
}
