// WO-3294: what a Browser section hands the frame to draw. A section maps its own rows to these, so
// the frame (search, expand/collapse, row look, hover actions, row menu) is one thing for every lane.
import type { ReactNode } from 'react'
import type { StatusTone } from '../../components/kit'
import type { IconId } from '../../commands/types'
import type { ProjectObjectRef } from '../../types/beds'
import type { MenuTarget } from '../registry/types'

export interface BrowserMenuItem {
  readonly id: string
  readonly label: string
  readonly danger?: boolean
  run(): void
}

export interface BrowserHoverAction {
  readonly id: string
  /** The accessible name; the button draws the icon only. */
  readonly label: string
  readonly icon: IconId
  run(): void
}

/** A short chip after a row's name (a setup letter on a part that several setups link). */
export interface BrowserChip {
  readonly id: string
  readonly label: string
  /** Filled: the setup being worked on. */
  readonly filled?: boolean
  /** The accessible name and tooltip. */
  readonly title: string
}

/** W1: how a row was pressed. */
export interface SelectHow {
  /** Ctrl, Cmd or Shift was held: add the row to (or drop it from) the picks. */
  readonly add: boolean
}

export interface BrowserNode {
  readonly key: string
  readonly name: string
  readonly meta?: string
  /** The row's hover tip; its name when absent. */
  readonly tip?: string
  readonly icon?: IconId
  readonly status?: StatusTone
  readonly muted?: boolean
  readonly selected?: boolean
  /** Short words drawn after the name (Edited, Stale, Locked). */
  readonly badges?: readonly string[]
  /** The project object the row stands for (right-click menu, eye). */
  readonly objectRef?: ProjectObjectRef
  /** What the row's right-click and more button open on when it is not a project object (a part
   *  folder); default the objectRef. */
  readonly menuTarget?: MenuTarget
  /** Chips drawn right after the name, always shown. */
  readonly chips?: readonly BrowserChip[]
  /** Existing sections nested inside a tree row (bed contents). */
  readonly content?: ReactNode
  readonly contentSearchText?: string
  /** Focus the owning workspace before a row action or object menu. */
  beforeAction?(): void
  readonly frameKey?: string
  readonly children?: readonly BrowserNode[]
  /** Children drawn at this row's own indent (a root row whose children are the tree). */
  readonly flatChildren?: boolean
  /** Whether the row starts open when it has children (default true). */
  readonly startsOpen?: boolean
  readonly hoverActions?: readonly BrowserHoverAction[]
  readonly menu?: readonly BrowserMenuItem[]
  /** Extra text the search also matches. */
  readonly searchText?: string
  /** Set when the row can be dragged; the drop target gets it back. */
  readonly dragId?: string
  /** Set when the row takes a drop (a folder); gets the dragged row's dragId. */
  onDropOn?(dragId: string): void
  /** A press on the row; `how.add` is set for Ctrl/Cmd/Shift-click (add to the picks). */
  onSelect?(how?: SelectHow): void
  onOpen?(): void
  /** Replaces the name with an editor while set (inline rename). */
  readonly editor?: ReactNode
}
