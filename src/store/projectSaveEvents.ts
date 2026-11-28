// Save baselines and model edits can change without a Zustand write.
const listeners = new Set<() => void>()

export function subscribeProjectSaveChanges(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function notifyProjectSaveChanges(): void {
  for (const listener of listeners) listener()
}
