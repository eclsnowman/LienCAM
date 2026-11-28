// M3-B4: which control a tooltip may anchor to, and which controls the New UI root tooltip serves
// (tooltip.tsx, useTooltipDelegate). Plain DOM reads, no React.

/** Whether a control is on screen to anchor a tooltip: still in the page, and not inside a
 *  hidden (display: none, visibility: hidden) ancestor. */
export function anchored(el: HTMLElement): boolean {
  if (!el.isConnected) return false
  return typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true })
}

/** The control under an event target that the root tooltip serves, and the text it shows (round 5:
 *  every button, text buttons included). An element with a data-tooltip shows its full text; a button,
 *  [role=button] or tab shows its accessible name, else its title, else the words it shows, with a
 *  key cap inside it (a tab's number) as the shortcut. A textless button inside a row with a
 *  data-tooltip names itself. A select shows its data-tooltip, else its name (sweep 11-02). Null for
 *  anything else, for a menu's entries (read in their menu), and
 *  for a control that carries its own tooltip (a kit Button, a useTooltip control). */
export function rootTipTarget(target: EventTarget | null): { readonly el: HTMLElement; readonly name: string; readonly shortcut?: string } | null {
  if (!(target instanceof Element)) return null
  if (target.closest('[data-kit="Button"], [data-kit-tipped]')) return null
  const told = target.closest<HTMLElement>('[data-tooltip]')
  const text = told?.getAttribute('data-tooltip')?.trim() ?? ''
  // a select names itself (its aria-label, its <label>, else its title), never by its options' words
  const select = target.closest<HTMLSelectElement>('select')
  if (select && !select.closest('[role="menu"], [role="listbox"]')) {
    if (told === select && text !== '') return { el: select, name: text }
    const name = nameOf(select) || [...(select.labels ?? [])].map(l => shownText(l, 'select')).join(' ').replace(/\s+/g, ' ').trim() || (select.getAttribute('title') ?? '').trim()
    return name === '' ? null : { el: select, name }
  }
  const found = target.closest<HTMLElement>('button, [role="button"], [role="tab"]')
  // a page-list row (.kit-window-nav) names itself in full on its face: it has a tip only when cut short
  // (it then carries a data-tooltip, set as the pointer comes in), never a repeat of its own words
  if (found?.closest('.kit-window-nav') && !found.hasAttribute('data-tooltip') && !told) return null
  const el = found?.closest('[role="menu"], [role="listbox"]') ? null : found
  const words = el ? shownText(el).replace(/\s+/g, ' ') : ''
  // a textless button names itself, even inside a row whose data-tooltip is the row's full name
  const own = el && (!told || told.contains(el) && told !== el) && words === '' ? nameOf(el) : ''
  if (el && own !== '') return { el, name: own }
  if (told && text !== '') return { el: told, name: text }
  if (!el) return null
  const name = nameOf(el) || (el.getAttribute('title') ?? '').trim() || words
  const key = [...el.querySelectorAll('kbd')].map(k => k.textContent?.trim() ?? '').filter(Boolean).join(' ')
  return name === '' ? null : { el, name, shortcut: key || undefined }
}

function nameOf(el: HTMLElement): string {
  const labelledBy = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
    .map(ref => document.getElementById(ref)?.textContent ?? '').join(' ')
  return (el.getAttribute('aria-label') ?? labelledBy).trim()
}

/** The text a control shows: its text nodes outside visually hidden parts (a clipped label, a
 *  shortcut key cap, an icon), and outside `skip` (a label's own select). */
export function shownText(el: HTMLElement, skip?: string): string {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let out = ''
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const parent = n.parentElement
    if (!parent || !n.textContent?.trim() || parent.closest('kbd, svg') || (skip && parent.closest(skip))) continue
    if (!visuallyHidden(parent, el)) out += n.textContent
  }
  return out.trim()
}

function visuallyHidden(from: HTMLElement, stop: HTMLElement): boolean {
  for (let e: HTMLElement | null = from; e && e !== stop.parentElement; e = e.parentElement) {
    const cs = getComputedStyle(e)
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.clipPath === 'inset(50%)' || cs.clip === 'rect(0px, 0px, 0px, 0px)') return true
  }
  return false
}
