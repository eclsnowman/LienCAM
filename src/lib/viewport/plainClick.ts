/** A click stays a click only if the whole press/release gesture stayed within five pixels. */
export interface ClickGesture { x: number; y: number; dragged: boolean; modified?: boolean }
export function trackClickMove(gesture: ClickGesture | null, x: number, y: number): void {
  if (gesture && (x - gesture.x) ** 2 + (y - gesture.y) ** 2 > 25) gesture.dragged = true
}
export function isClick(event: { button: number; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; clientX: number; clientY: number }, gesture: ClickGesture | null): boolean {
  if (event.button !== 0) return false
  trackClickMove(gesture, event.clientX, event.clientY)
  return gesture?.dragged !== true
}

export function isPlainClick(event: Parameters<typeof isClick>[0], gesture: ClickGesture | null): boolean {
  return !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && gesture?.modified !== true && isClick(event, gesture)
}
