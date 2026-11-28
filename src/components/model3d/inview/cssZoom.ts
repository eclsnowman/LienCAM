// The CSS zoom an element is drawn at. The New UI zooms its whole shell (--ui2-scale; Auto is 1.5 on a
// 3840 screen). SceneRuntime.projectToCanvas measures the canvas with getBoundingClientRect, so it
// answers in screen pixels, while a box placed inside the zoomed shell is laid out in its own CSS
// pixels: divide by this before placing one, or it lands that many times too far from the corner.
// 1 where the browser does not report it (jsdom) or nothing is zoomed. Pure DOM read.
export function cssZoomOf(el: Element | null | undefined): number {
  const z = el == null ? undefined : (Reflect.get(el, 'currentCSSZoom') as unknown)
  return typeof z === 'number' && Number.isFinite(z) && z > 0 ? z : 1
}
