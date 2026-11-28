// Part editor audit (11-04): a tool's hint line ("Fillet: select edges in the viewport.") is a console
// event, and the console pill shows the latest event. When the tool ended, nothing newer arrived, so
// the pill kept telling the operator to select edges for a tool that was gone. The part editor marks
// a hint line ended when its tool ends; the pill skips ended hint lines (the console card still
// lists them, as history).
const ended = new Set<number>()
const listeners = new Set<() => void>()
let version = 0

/** The console event `id` named a tool that has now ended. */
export function endToolHint(id: number): void {
  if (ended.has(id)) return
  ended.add(id)
  version++
  for (const l of [...listeners]) l()
}

export function endedToolHints(): ReadonlySet<number> {
  return ended
}

export function toolHintsVersion(): number {
  return version
}

export function subscribeToolHints(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
