// WO-3279: the footer buttons Card, Dialog, Window and Confirm share (not exported from the kit barrel).
import { resolveMessage } from '../../../notices'
import type { CardAction, CardProps } from '../types'
import { useTooltip } from './tooltip'

export function ActionButton({ action, role, danger, second }: { action: CardAction; role: 'ghost' | 'cancel' | 'primary'; danger?: boolean; second?: boolean }) {
  const a = action.availability
  const ready = a === undefined || a.ready
  // only an unavailable action has a tooltip (its reason); the button element is the same either
  // way, so focus survives availability flipping and a ready action stops no key
  const tooltip = useTooltip(ready ? '' : resolveMessage(a.reason, a.params))
  return (
    <>
      <button
        type="button"
        className={`kit-card-${role}`}
        data-danger={danger ? 'true' : undefined}
        data-ghost2={second ? '' : undefined}
        data-unavailable={ready ? undefined : 'true'}
        data-lock={!ready && a.lock ? 'true' : undefined}
        aria-disabled={ready ? undefined : true}
        {...tooltip.props}
        onClick={() => { if (ready) action.onPress() }}
      >
        {action.label}
      </button>
      {tooltip.tip}
    </>
  )
}

export function Footer({ footer, danger, start }: { footer: CardProps['footer']; danger?: boolean; start?: readonly CardAction[] }) {
  if (!footer && !start?.length) return null
  return (
    <footer className="kit-card-footer">
      {start !== undefined && start.length > 0 ? (
        <span className="kit-card-footer-start">
          {start.map(a => <ActionButton key={a.label} action={a} role="ghost" />)}
          {footer?.ghost && <ActionButton action={footer.ghost} role="ghost" />}
          {footer?.ghost2 && <ActionButton action={footer.ghost2} role="ghost" second />}
        </span>
      ) : (
        <>
          {footer?.ghost && <ActionButton action={footer.ghost} role="ghost" />}
          {footer?.ghost2 && <ActionButton action={footer.ghost2} role="ghost" second />}
        </>
      )}
      {footer?.cancel && <ActionButton action={footer.cancel} role="cancel" />}
      {footer?.secondary && <ActionButton action={footer.secondary} role="cancel" />}
      {footer?.primary && <ActionButton action={footer.primary} role="primary" danger={danger} />}
    </footer>
  )
}
