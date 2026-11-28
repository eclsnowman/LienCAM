// WO-3275 debt pay-down (11-04): the one native select the classic feature dialogs' rows share
// (as HoleDialog's rows do, WO-3360), filling the rest of its row. Same element, same look.
import type { ReactNode } from 'react'
import './dialogRows.css'

export interface RowSelectProps {
  testId: string
  value: string
  onChange(value: string): void
  disabled?: boolean
  /** may shrink below its options' width (a long chain name) */
  shrink?: boolean
  children: ReactNode
}

export function RowSelect({ testId, value, onChange, disabled, shrink, children }: RowSelectProps) {
  return (
    <select data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={shrink ? 'mdlg-grow-shrink' : 'mdlg-grow'}>
      {children}
    </select>
  )
}
