// One store-backed host for all confirm requests, rendered with the New UI kit.
import { useEffect } from 'react'
import { Confirm } from '../../components/kit'
import { textFor, useText } from '../../i18n'
import { useCamStore } from '../../store'

const shellText = textFor('app-shell-settings-menus')

export function ConfirmModal() {
  useText('app-shell-settings-menus')
  const confirmDialog = useCamStore((s) => s.confirmDialog)
  const resolveConfirm = useCamStore((s) => s.resolveConfirm)
  const resolveConfirmChoice = useCamStore((s) => s.resolveConfirmChoice)

  // Keyboard: Escape cancels, Enter confirms - the same affordances the native
  // dialog gave, kept for parity. Effect is a no-op while no confirm is pending.
  // Enter on a focused button is that button's own activation: Enter on a
  // focused Cancel must cancel, never approve (Codex audit BUG-485). The
  // dialog-wide Enter shortcut only applies when focus is on no control.
  useEffect(() => {
    if (!confirmDialog) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') { e.preventDefault(); resolveConfirm(false) }
      else if (e.key === 'Enter') {
        const target = e.target instanceof Element ? e.target : null
        if (target?.closest('button, a[href], input, select, textarea, [role="button"]')) return
        e.preventDefault(); resolveConfirm(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmDialog, resolveConfirm])

  return <Confirm open={confirmDialog !== null} testId="confirm-dialog"
    title={confirmDialog?.title ?? ''} sentence={confirmDialog?.body ?? ''}
    actionLabel={confirmDialog?.confirmLabel ?? ''} cancelLabel={confirmDialog?.cancelLabel ?? ''}
    altLabel={confirmDialog?.altLabel} danger={confirmDialog?.tone === 'danger'}
    closeLabel={shellText('ConfirmModal.cancel')} focusAction dismissOnBackdrop
    onCancel={() => resolveConfirm(false)} onConfirm={() => resolveConfirm(true)}
    onAlt={() => resolveConfirmChoice('alt')} />
}
