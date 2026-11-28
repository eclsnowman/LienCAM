// WO-3294: what the Setup card should start as when it opens for a NEW setup: blank, or the second
// side of an existing setup (Setup > Setup > Flip side). The card consumes it once.
import { useCamStore } from '../../store'

let flipOf: string | null = null
let stockFromPart = false

export const setupIntent = {
  /** Open the Setup card for a new setup; `flipOfSetupId` makes it that setup's second side. */
  openNew(flipOfSetupId: string | null = null): void {
    stockFromPart = false
    flipOf = flipOfSetupId
    useCamStore.getState().openModal('new-setup')
  },
  /** The existing stock-from-part flow: pick a source in a new setup's Stock section. */
  openFromPart(): void {
    flipOf = null
    stockFromPart = true
    useCamStore.getState().openModal('new-setup')
  },
  takeStockFromPart(): boolean {
    const value = stockFromPart
    stockFromPart = false
    return value
  },
  /** The flip target the card was opened with; reading it clears it. */
  take(): string | null {
    const value = flipOf
    flipOf = null
    return value
  },
  peek: (): string | null => flipOf,
}
