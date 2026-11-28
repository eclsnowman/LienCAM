// W3 (decision 3): Stock (the ribbon button, a stock row's Edit stock) opens a setup's own card with
// its Stock section in view; that section is the one place a stock is edited.
import { useCamStore } from '../../store'
import { getViewport } from '../../store/slices/setup'
import { useClampUi } from '../../components/workholding/ClampEditor'
import { objectPick } from './objectPick'

export function openSetupStock(setupId: string | null = useCamStore.getState().project.activeSetupId): void {
  if (setupId === null) return
  const s = useCamStore.getState()
  if (s.activeModal === 'edit-setup' || s.activeModal === 'new-setup') s.closeModal()
  objectPick.pickBed(null)
  useClampUi.getState().selectClamp(null)
  s.setActiveSetup(setupId)
  s.setSelectedStock(null)
  s.setSelectedGeometry(null)
  if (s.viewer.brepSelections.length > 0) s.setBrepSelections([])
  getViewport()?.setSelectedPart?.(null)
  // the card mounts on the next frame; bring its Stock section into view
  requestAnimationFrame(() => { document.querySelector('[data-testid="setup-card-stock"]')?.scrollIntoView?.({ block: 'nearest' }) })
}
