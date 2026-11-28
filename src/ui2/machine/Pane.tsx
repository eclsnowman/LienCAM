// WO-3321: one pane of the full-screen Machine window (M1 w2-machine, w3-machine-area): a card on
// the window ground with a header (title, a one-line caption, then what sits at its right end:
// the "to fix" pill, the page's actions) and a body that scrolls inside itself (spec 5.1 rule 1).
import type { ReactNode } from 'react'

export interface PaneProps {
  readonly title: string
  readonly caption?: string
  readonly end?: ReactNode
  readonly testId?: string
  readonly className?: string
  readonly children?: ReactNode
  readonly footer?: ReactNode
}

export function Pane({ title, caption, end, testId, className, children, footer }: PaneProps) {
  return (
    <section className={`ui2-pane${className ? ` ${className}` : ''}`} data-testid={testId} aria-label={title}>
      <header className="ui2-pane-head">
        <span className="ui2-pane-title">{title}</span>
        {caption !== undefined && <span className="ui2-pane-caption">{caption}</span>}
        <span className="ui2-pane-end">{end}</span>
      </header>
      <div className="ui2-pane-body">{children}</div>
      {footer !== undefined && <footer className="ui2-pane-foot">{footer}</footer>}
    </section>
  )
}
