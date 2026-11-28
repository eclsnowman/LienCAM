// WO-3280: the Show card (spec 9): bottom right of the view, its header is the button, the list
// opens upward, one checkbox (kit Toggle) per row. The screen keeps the open state when it wants it remembered.
// M3 (B2): the one place for view options. The Look control on top, the rows by group with the
// checkbox before each label, a permanently listed move group, and
// fold-out rows (height planes, section view) last.
import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import type { ShowCardProps, ShowItem } from '../types'
import { Toggle } from '../inputs/parts'

function Row({ item, onToggle }: { item: ShowItem; onToggle: ShowCardProps['onToggle'] }) {
  // 11-05 (owner): on/off is the kit checkbox (spec: Toggle), not a round mark that reads as a radio
  return (
    <div className="kit-showcard-row" data-row={item.id}>
      {item.swatchVar !== undefined && <span className="kit-swatch" style={{ '--kit-swatch': `var(${item.swatchVar})` } as CSSProperties} aria-hidden="true" />}
      <Toggle on={item.visible} label={item.label} ariaLabel={item.label} availability={item.availability} onChange={on => onToggle(item.id, on)} />
      {item.after !== undefined && <span className="kit-showcard-after">{item.after}</span>}
    </div>
  )
}

function Fold({ id, label, open, onOpen, count, children }: {
  id: string; label: string; open: boolean; onOpen(open: boolean): void; count?: string; children: ReactNode
}) {
  return (
    <>
      <button type="button" className="kit-showcard-fold" data-fold={id} aria-expanded={open} onClick={() => onOpen(!open)}>
        <span className="kit-showcard-label">{label}</span>
        {count !== undefined && <span className="kit-showcard-count">{count}</span>}
        <span className="kit-showcard-chevron" aria-hidden="true" />
      </button>
      {open && <div className="kit-showcard-foldbody" data-fold-body={id}>{children}</div>}
    </>
  )
}

export function ShowCard(p: ShowCardProps) {
  const [own, setOwn] = useState(p.defaultOpen ?? false)
  // what the operator opened or shut; a fold not touched yet takes its item's foldOpen (M3 B12)
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map())
  const open = p.open ?? own
  const header = useRef<HTMLButtonElement>(null)
  const set = (next: boolean) => { setOwn(next); p.onOpenChange?.(next) }
  const fold = (id: string) => ({
    open: folds.get(id) ?? p.items.some(i => i.id === id && i.fold !== undefined && i.foldOpen === true),
    onOpen: (next: boolean) => setFolds(prev => new Map(prev).set(id, next)),
  })
  const keyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || !open) return
    e.stopPropagation()
    set(false)
    header.current?.focus()
  }
  const rows = p.items.filter(i => i.fold === undefined)
  const outs = p.items.filter(i => i.fold !== undefined)
  const folded = p.foldedGroup
  const foldedRows = folded === undefined ? [] : rows.filter(i => i.group === folded.group)
  return (
    <div className="kit-showcard" data-kit="ShowCard" data-view-obstacle="" data-testid={p.testId} data-open={open} data-dir="up" onKeyDown={keyDown}>
      {open && (
        <div className="kit-showcard-list" data-pinned={foldedRows.length > 0}>
          <div className="kit-showcard-options">
          {p.head !== undefined && (
            <div className="kit-showcard-head">
              <div className="kit-showcard-group">{p.head.label}</div>
              {p.head.content}
            </div>
          )}
          {rows.filter(i => folded === undefined || i.group !== folded.group).map((i, n, list) => (
            <div key={i.id}>
              {i.group !== undefined && i.group !== list[n - 1]?.group && <div className="kit-showcard-group">{i.group}</div>}
              <Row item={i} onToggle={p.onToggle} />
            </div>
          ))}
          {outs.map(i => (
            <div key={i.id} className="kit-showcard-out">
              {i.toggleFold ? <>
                <Row item={i} onToggle={p.onToggle} />
                {i.visible && <div className="kit-showcard-foldbody" data-fold-body={i.id}>{i.fold}</div>}
              </> : <Fold id={i.id} label={i.label} {...fold(i.id)}>{i.fold}</Fold>}
            </div>
          ))}
          </div>
          {folded !== undefined && foldedRows.length > 0 && <div className="kit-showcard-moves" data-many={foldedRows.length > 8}>
            <div className="kit-showcard-group">{folded.group}<span className="kit-showcard-count">{folded.count}</span></div>
            {foldedRows.map(i => <Row key={i.id} item={i} onToggle={p.onToggle} />)}
          </div>}
        </div>
      )}
      <button ref={header} type="button" className="kit-showcard-header" aria-expanded={open} onClick={() => set(!open)}>
        <span>{p.title}</span>{p.summary !== undefined && <span className="kit-showcard-summary">{p.summary}</span>}<span className="kit-caret" data-up aria-hidden="true" />
      </button>
    </div>
  )
}
