// M3 B7: a setup handed to Control from another workspace (the New UI's Send to Control with the
// Post view closed). The program panel loads it through its own Load ▸ Setup, the same door, the
// same checks and the same console lines, as soon as it is shown.

let waiting: string | null = null
const listeners = new Set<() => void>()

/** Ask Control to load this setup, as its Load ▸ Setup menu does. */
export function sendSetupToControl(setupId: string): void {
  waiting = setupId
  for (const listener of [...listeners]) listener()
}

/** The setup waiting for Control, taken (once). */
export function takeSetupForControl(): string | null {
  const taken = waiting
  waiting = null
  return taken
}

export function subscribeSetupForControl(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
