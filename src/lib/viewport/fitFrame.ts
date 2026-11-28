/** Canvas-local CSS pixels; independent of renderer DPR and shell scale. */
export interface FitFrame {
  left: number
  top: number
  width: number
  height: number
  fullWidth: number
  fullHeight: number
}

export function frameFromEdges(fullWidth: number, fullHeight: number, left = 0, right = fullWidth, top = 0, bottom = fullHeight): FitFrame {
  left = Math.max(0, Math.min(left, fullWidth - 1))
  top = Math.max(0, Math.min(top, fullHeight - 1))
  return { left, top, width: Math.max(1, Math.min(right, fullWidth) - left),
    height: Math.max(1, Math.min(bottom, fullHeight) - top), fullWidth, fullHeight }
}

export const CONTROL_FRAME_PARTS = '.control-col-left, .control-col-right, .control-gcode-list, .ui2-control-layer-row, .ui2-control-preview-rail, .ui2-control-centre .control-console-panel, .ui2-control-run-section, .control-transport'

/** Read the real panel edges, including dragged widths, wrapped top rows and folds. */
export function controlFitFrame(element: HTMLElement): FitFrame | null {
  const root = element.closest<HTMLElement>('.ui2-control-floating')
  if (!root) return null
  const canvas = element.getBoundingClientRect()
  if (!canvas.width || !canvas.height) return null
  const sx = element.clientWidth / canvas.width, sy = element.clientHeight / canvas.height
  const rect = (selector: string) => {
    const node = root.querySelector<HTMLElement>(selector)
    return node?.getClientRects().length ? node.getBoundingClientRect() : null
  }
  const left = rect('.control-col-left'), right = rect('.control-col-right'), list = rect('.control-gcode-list')
  const row = rect('.ui2-control-layer-row'), rail = rect('.ui2-control-preview-rail')
  // Compact mode places Console in the side stack; Run then bounds the centre.
  const console = rect('.ui2-control-centre .control-console-panel')
  const lower = console ?? rect('.ui2-control-run-section') ?? rect('.control-transport')
  return frameFromEdges(element.clientWidth, element.clientHeight,
    ((left?.right ?? canvas.left) - canvas.left) * sx,
    (Math.min(right?.left ?? canvas.right, list?.left ?? canvas.right) - canvas.left) * sx,
    (Math.max(row?.bottom ?? canvas.top, rail?.bottom ?? canvas.top) - canvas.top) * sy,
    ((lower?.top ?? canvas.bottom) - canvas.top) * sy)
}

/** Furniture can resize without resizing the canvas. Observe its current nodes,
 * including replacements after load/connect, and coalesce measurements per frame. */
export function observeFitFrame(element: HTMLElement, read: () => FitFrame, refit: () => void): () => void {
  const root = element.closest('.ui2-control-floating') ?? element.closest('.ui2-cam')
  if (!root || typeof ResizeObserver === 'undefined') return () => undefined
  let previous = JSON.stringify(read()), frame = 0
  const observed = new Set<Element>()
  const schedule = () => { if (!frame) frame = requestAnimationFrame(sync) }
  const resize = new ResizeObserver(schedule)
  function sync() {
    frame = 0
    const nodes = new Set<Element>([root!, ...root!.querySelectorAll(`${CONTROL_FRAME_PARTS}, .sim-panel, .ui2-vtool, .ui2-panelslot`)])
    for (const node of observed) if (!nodes.has(node)) { resize.unobserve(node); observed.delete(node) }
    for (const node of nodes) if (!observed.has(node)) { resize.observe(node); observed.add(node) }
    const next = JSON.stringify(read())
    if (next !== previous) { previous = next; refit() }
  }
  sync()
  // A cube rotation or readout text update cannot move the framing furniture.
  // ResizeObserver owns size changes; mutations only discover replaced furniture
  // and explicit layout/visibility changes. Never measure for decorative writes.
  const furniture = `${CONTROL_FRAME_PARTS}, .sim-panel, .ui2-vtool, .ui2-panelslot`
  const relevant = (node: Node) => node instanceof Element
    && (node === root || node.matches(furniture) || node.querySelector(furniture) !== null)
  const mutations = new MutationObserver(records => {
    if (records.some(record => record.type === 'attributes' ? relevant(record.target)
      : [...record.addedNodes, ...record.removedNodes].some(relevant))) schedule()
  })
  mutations.observe(root, {subtree:true,childList:true,attributes:true,attributeFilter:['class','hidden','style']})
  return () => { cancelAnimationFrame(frame); resize.disconnect(); mutations.disconnect() }
}
