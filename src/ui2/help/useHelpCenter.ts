// WO-3389 (design W3-2): what the New UI's Help center shows, as one hook. The same choices as the
// classic Help center (HELP-1, HELP-QA-6, WO-413): the start topic comes from a hotlink, then the
// console's error link, then the first suggestion for what the operator was doing (snapshotted when
// Help opens, so the list never reshuffles under them); search replaces the list with the matches.
import { useEffect, useMemo, useState } from 'react'
import { useCamStore } from '../../store'
import { HELP_CATEGORIES } from '../../help/categories'
import { deriveHelpContext, rankTopics } from '../../help/helpContext'
import { useHelpContext } from '../../help/helpContextStore'
import { isHelpOpen, useHelpOpen } from '../../help/helpOpen'
import { helpIndex, helpIndexEntry, loadTopic } from '../../help/registry'
import type { ContextKey, HelpIndexEntry, HelpTopic } from '../../help/types'

const DEFAULT_TOPIC_ID = 'setup-wcs'
const ERROR_TOPIC_ID = 'error-details'

/** Form and Relief are modes of the Model screen; Help opened in one suggests its topics first. */
function modelModeKeys(): string[] {
  if (typeof document === 'undefined') return []
  const keys: string[] = []
  if (document.querySelector('[data-testid="form-palette-shell"]')) keys.push('interaction:form')
  if (document.querySelector('[data-testid="relief-palette-shell"]')) keys.push('interaction:relief')
  return keys
}

export type HelpNavView = 'suggested' | 'all'

export interface HelpCenterState {
  readonly open: boolean
  readonly index: readonly HelpIndexEntry[]
  readonly query: string
  setQuery(query: string): void
  readonly searching: boolean
  /** The topics the search matched (all topics when not searching). */
  readonly matches: readonly HelpIndexEntry[]
  readonly suggested: readonly HelpIndexEntry[]
  readonly view: HelpNavView
  setView(view: HelpNavView): void
  /** Categories that hold topics, each with its topics. */
  readonly categories: readonly { readonly id: string; readonly label: string; readonly topics: readonly HelpIndexEntry[] }[]
  /** The topic on the page (it follows the matches while searching). */
  readonly selected: HelpIndexEntry | null
  select(id: string): void
  /** The selected topic's body, once its chunk has loaded. */
  readonly body: HelpTopic | null
}

export function useHelpCenter(): HelpCenterState {
  const activeModal = useCamStore(s => s.activeModal)
  const overlay = useHelpOpen(s => s.overlay)
  const requested = useHelpOpen(s => s.requested)
  const open = isHelpOpen(activeModal, overlay)
  const index = helpIndex()
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState(DEFAULT_TOPIC_ID)
  const [view, setView] = useState<HelpNavView>('suggested')
  const [activeKeys, setActiveKeys] = useState<ContextKey[]>([])
  const [body, setBody] = useState<HelpTopic | null>(null)

  // on open: snapshot the context, pick the start topic and the list view
  useEffect(() => {
    if (!open) return
    setQuery('')
    const forced = activeModal === 'help-errors' ? ['error:recent'] : []
    const keys = [...new Set([...forced, ...useHelpContext.getState().pushed, ...modelModeKeys(), ...deriveHelpContext(useCamStore.getState())])]
    setActiveKeys(keys)
    const suggested = rankTopics(helpIndex(), keys).suggested
    const asked = useHelpOpen.getState().requested
    setSelectedId(asked && helpIndexEntry(asked.topicId)
      ? asked.topicId
      : activeModal === 'help-errors' ? ERROR_TOPIC_ID : (suggested[0]?.id ?? DEFAULT_TOPIC_ID))
    const askedInSuggested = asked ? suggested.some(e => e.id === asked.topicId) : false
    setView(suggested.length > 0 && (!asked || askedInSuggested) ? 'suggested' : 'all')
  }, [activeModal, open])

  // a hotlink pressed while Help is open re-selects its topic
  useEffect(() => {
    if (!open || !requested || !helpIndexEntry(requested.topicId)) return
    setSelectedId(requested.topicId)
    if (!rankTopics(helpIndex(), activeKeys).suggested.some(e => e.id === requested.topicId)) setView('all')
  }, [open, requested, activeKeys])

  const needle = query.trim().toLowerCase()
  const matches = useMemo(
    () => needle === '' ? index : index.filter(e => `${e.title} ${e.summary} ${e.keywords}`.toLowerCase().includes(needle)),
    [index, needle],
  )
  const selected = matches.find(e => e.id === selectedId) ?? matches[0] ?? null
  const effectiveId = selected?.id ?? null
  const suggested = useMemo(() => rankTopics(index, activeKeys).suggested, [index, activeKeys])
  const categories = useMemo(() => HELP_CATEGORIES
    .map(c => ({ id: c.id as string, label: c.label, topics: index.filter(e => e.category === c.id) }))
    .filter(c => c.topics.length > 0), [index])

  // bodies are code-split per category: load whatever is on the page
  useEffect(() => {
    if (!open || effectiveId === null) return
    let stale = false
    void loadTopic(effectiveId).then(topic => { if (!stale) setBody(topic) })
    return () => { stale = true }
  }, [open, effectiveId])

  return {
    open, index, query, setQuery, searching: needle !== '', matches, suggested, view, setView, categories,
    selected, select: setSelectedId, body: body !== null && body.id === effectiveId ? body : null,
  }
}
