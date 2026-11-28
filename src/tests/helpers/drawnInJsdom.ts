// jsdom has no layout, so getClientRects() is always empty there and every element reads as
// "not drawn". Product code that only lets a field the operator can see take a key
// (useTypeToSet: `input.getClientRects().length === 0`) then never acts in a unit test.
// drawnInJsdom() gives jsdom the browser's answer for that one question: a connected element
// with no `hidden` or `display: none` on it or an ancestor has one rect; anything else has none.
// It returns the restore function; call it in afterEach.
export function drawnInJsdom(): () => void {
  const original = Element.prototype.getClientRects
  Element.prototype.getClientRects = function (this: Element): DOMRectList {
    const rects: DOMRect[] = isDrawn(this) ? [new DOMRect(0, 0, 40, 20)] : []
    return Object.assign(rects, { item: (i: number) => rects[i] ?? null }) as unknown as DOMRectList
  }
  return () => { Element.prototype.getClientRects = original }
}

function isDrawn(el: Element): boolean {
  if (!el.isConnected) return false
  for (let at: Element | null = el; at !== null; at = at.parentElement) {
    if (at.hasAttribute('hidden')) return false
    if (at instanceof HTMLElement && at.style.display === 'none') return false
  }
  return true
}
