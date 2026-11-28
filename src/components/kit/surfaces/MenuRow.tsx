import type { ReactNode } from 'react'

/** A row in a drop panel, including picture choices. The kit owns its look and keyboard
 *  navigation just as it does for ContextMenu; the screen supplies only its content/action. */
export function MenuRow({ children, hint, disabled, testId, onPress }: {
  children: ReactNode
  hint?: string
  disabled?: boolean
  testId?: string
  onPress(): void
}) {
  return (
    <button type="button" role="menuitem" className="kit-menuitem" disabled={disabled}
      data-testid={testId} data-tooltip={hint} onClick={onPress}
      onKeyDown={e => {
        const rows = [...e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')]
        const index = rows.indexOf(e.currentTarget)
        const next = e.key === 'ArrowDown' ? (index + 1) % rows.length
          : e.key === 'ArrowUp' ? (index + rows.length - 1) % rows.length
          : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : -1
        if (next >= 0) { e.preventDefault(); rows[next]?.focus() }
      }}>
      {children}
    </button>
  )
}
