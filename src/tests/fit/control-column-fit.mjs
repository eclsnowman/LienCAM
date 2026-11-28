/** Strict geometry check for the connected machine screen. The general DOM
 * detector permits scrolling lists, so scrollbar regressions need this check. */
export const MACHINE_CONTROL_VIEWPORT = { width: 1120, height: 630 }
export const MACHINE_CONTROL_DPR = 1.5

export function assertControlColumnFit(fit) {
  if (fit.scrollHeight > fit.clientHeight || fit.scrollWidth > fit.clientWidth
    || !fit.connected || !fit.newUi || !fit.consoleVisible || !fit.consoleTitleVisible
    || !fit.consoleToggleVisible || fit.controlCount !== 27 || fit.clippedControls.length) {
    throw new Error(`Connected Control does not fit: ${JSON.stringify(fit)}`)
  }
}

export function controlColumnFit() {
  const column = document.querySelector('.control-col-left .ui2-control-col-scroll')
  if (!column) throw new Error('Connected Control left column is missing')
  const bounds = column.getBoundingClientRect()
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const contained = el => {
    const r = el.getBoundingClientRect()
    return r.top >= bounds.top && r.bottom <= Math.min(bounds.bottom, innerHeight)
      && r.left >= bounds.left && r.right <= Math.min(bounds.right, innerWidth)
  }
  const controls = [...column.querySelectorAll('button, input, select')].filter(visible)
  const consolePanel = column.querySelector('.control-console-panel')
  const consoleTitle = consolePanel?.querySelector('.ui2-console-title, .panel-title')
  return {
    viewport: { width: innerWidth, height: innerHeight }, dpr: devicePixelRatio,
    connected: !!document.querySelector('[data-testid="control-disconnect"]'),
    newUi: !!document.querySelector('[data-testid="ui2-shell"]'),
    scrollHeight: column.scrollHeight, clientHeight: column.clientHeight,
    scrollWidth: column.scrollWidth, clientWidth: column.clientWidth,
    modules: [...column.querySelectorAll('[data-module]')].map(el => el.dataset.module),
    consoleVisible: !!consolePanel && visible(consolePanel) && contained(consolePanel),
    consoleTitleVisible: !!consoleTitle && visible(consoleTitle) && contained(consoleTitle),
    consoleToggleVisible: !!consolePanel?.querySelector('[data-testid="control-console-toggle"]')
      && contained(consolePanel.querySelector('[data-testid="control-console-toggle"]')),
    controlCount: controls.length,
    clippedControls: controls.filter(el => !contained(el)).map(el => el.dataset.testid || el.getAttribute('aria-label') || el.textContent.trim()),
  }
}
