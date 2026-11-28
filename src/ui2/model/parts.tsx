// WO-3310: two small parts the Model screens share: a monochrome icon button for card headers and
// row actions (spec 6.6, 26 square, never under the hit floor), and the menu it can open (a card
// without header or footer, spec 6.9). The glyphs are chrome (search, add, eye, more), not commands,
// so they come from the app's line-icon set rather than the command icon family.
import { useState, type ReactElement, type ReactNode } from 'react'
import { Tooltip } from '../../components/kit'
import { RibbonDropPanel, useDropMenu } from '../ribbon-menu/RibbonDropMenu'

export function IconButton(p: { label: string; tip?: string; testId?: string; pressed?: boolean; onPress(): void; children: ReactNode }): ReactElement {
  return (
    <Tooltip text={p.tip ?? p.label}>
      <button
        type="button"
        className="ui2-model-iconbtn"
        aria-label={p.label}
        aria-pressed={p.pressed}
        data-testid={p.testId}
        onClick={e => { e.stopPropagation(); p.onPress() }}
      >
        {p.children}
      </button>
    </Tooltip>
  )
}

export interface MenuItem {
  readonly id: string
  readonly label: string
  /** The current one of a list (the open model). */
  readonly current?: boolean
  /** M3-D2: a small tag after the label (a part's 2D or 3D), its kind and its tooltip. */
  readonly badge?: string
  readonly badgeKind?: string
  readonly badgeTip?: string
  /** Design redo step 3: the heading of the group the item opens (drawn above it when it differs
   *  from the previous item's), such as "Bed 1 › Setup A". */
  readonly group?: string
  /** Part configurations: quiet words at the row's right ("default · 2 places"). */
  readonly meta?: string
  /** Part configurations: a rule above the row (the menu's commands after its list). */
  readonly divider?: boolean
  /** Part configurations: the row's hover line. */
  readonly tip?: string
  run(): void
}

/** A trigger that opens a menu under it, on the shared ribbon drop-down card; Escape, a pick or a
 *  press outside it closes it. */
export function MenuButton(p: {
  label: string; testId: string; items: readonly MenuItem[]; trigger: (open: boolean, toggle: () => void) => ReactNode; caption?: string
  /** Design redo step 3: drawn at the top of the open menu (the part switcher's Find field). */
  top?: ReactNode
}): ReactElement {
  const drop = useDropMenu()
  const [wrap, setWrap] = useState<HTMLSpanElement | null>(null)
  const open = drop.anchor !== null
  return (
    <span
      ref={setWrap}
      className="ui2-model-menuwrap"
      {...drop.wrapProps}
      onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); drop.close() } }}
    >
      {p.trigger(open, () => drop.toggle(wrap))}
      {drop.anchor !== null && (
        <RibbonDropPanel
          anchor={drop.anchor} label={p.label} testId={`${p.testId}-menu`} className="ui2-model-menu" role="menu"
          align={drop.anchor.closest('.kit-browserrow-actions') !== null ? 'end' : 'start'} onClose={drop.close}
        >
          {p.caption !== undefined && <span className="ui2-model-menucaption kit-menucaption" aria-hidden="true">{p.caption}</span>}
          {p.top}
          {p.items.map((item, i) => [
            item.group !== undefined && item.group !== p.items[i - 1]?.group && (
              <span key={`${item.id}-group`} className="ui2-switcher-group kit-menucaption" role="presentation">{item.group}</span>
            ),
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="ui2-model-menuitem kit-menuitem"
              data-current={item.current ?? false}
              data-divider={item.divider || undefined}
              data-tooltip={item.tip}
              data-testid={`${p.testId}-${item.id}`}
              onClick={e => { e.stopPropagation(); drop.close(); item.run() }}
            >
              {item.label}
              {item.badge !== undefined && (
                <span className="ui2-part-badge" data-definition={item.badgeKind} data-tooltip={item.badgeTip}>{item.badge}</span>
              )}
              {item.meta !== undefined && <span className="ui2-model-menumeta">{item.meta}</span>}
            </button>,
          ])}
        </RibbonDropPanel>
      )}
    </span>
  )
}
