/** Keep the scene and session alive while Three rebuilds its WebGL state.
 * Install after WebGLRenderer so its restored listener runs before ours. */
export function installContextRecovery(
  canvas: HTMLCanvasElement,
  repaint: () => void,
  restore: () => void = () => {},
) {
  let lost = false
  let disposed = false
  const waiting = new Set<() => void>()
  const onLost = (event: Event) => {
    // Cancelling the default action permits the browser to restore this context.
    event.preventDefault()
    lost = true
  }
  const onRestored = () => {
    lost = false
    restore()
    for (const resolve of waiting) resolve()
    waiting.clear()
    repaint()
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible' && !lost) repaint()
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)
  document.addEventListener('visibilitychange', onVisible)
  return {
    get lost() { return lost },
    // Offscreen thumbnails must wait rather than cache an empty PNG during loss.
    async ready() {
      if (lost && !disposed) await new Promise<void>(resolve => waiting.add(resolve))
    },
    dispose() {
      disposed = true
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      document.removeEventListener('visibilitychange', onVisible)
      for (const resolve of waiting) resolve()
      waiting.clear()
    },
  }
}
