// WO-3298 (UI M2 W2-5a): Control's Main view in the New UI, the Run layout
// (docs/design/control/CONTROL-LAYOUT.md 2.2): Machine, Position, Work offsets and Tool on the
// left; the Program module in the centre with the preview at the full height of the column and
// the G-code list beside it, the locked Run section (E-STOP, CYCLE START, Feed hold, Stop/Reset,
// step row) under the list, the progress row and the console under both; Jog, Overrides, Spindle
// and Macros on the right. Places come from the operator's layout (WO-3308's useControlLayout:
// column, order, shown, folded); the window size changes widths only, and the operator's dragged
// widths and preview split are kept per machine. The modules are today's panels, unchanged in what
// they do: this file only places and frames them. Exactly one Run section is mounted.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Button, Segmented } from '../../components/kit'
import { useText } from '../../i18n'
import { ArrangeColumn } from '../control-arrange/ArrangeColumn'
import { ArrangeWindow } from '../control-arrange/ArrangeWindow'
import type { ControlModuleId, ModulePlacement } from '../control-arrange/layout'
import type { ControlLayoutApi } from '../control-arrange/useControlLayout'
import { machineKey } from '../../store/slices/controlLayouts'
import { useControlRunWidths, type RunWidthId } from '../../store/slices/control'
import { useFitText } from './fitText'
import { observeControlFontSubjects } from './controlFontSubjects'
import { MAX_TIGHT_LEVEL, stackAtLevel, useColumnStackLevel, useColumnTight } from './columnTight'
import { RUN_WIDTH_LIMITS, clampRunWidth, controlMetrics, fitRunWidths, type ControlMetrics } from './layout'
import './control.css'
import './controlFloating.css'

/** The size facts the page needs: compact, short, and whether the machine bar is in the tab row. */
export interface RunSize { readonly compact: boolean; readonly short: boolean; readonly barInTabs: boolean }

/** What the page hands the layout: every module, and the locked Run section on its own. */
export type ControlRunModules = Readonly<Record<ControlModuleId | 'run', ReactNode>>

const MODULE_LABEL = {
  machine: 'module.machine', position: 'module.position', offsets: 'module.offsets', tool: 'module.tool',
  program: 'module.program', console: 'module.console', jog: 'module.jog', overrides: 'module.overrides',
  spindle: 'module.spindle', macros: 'module.macros', cycleLog: 'module.cycleLog', simulatedPart: 'module.simulatedPart',
} as const satisfies Record<ControlModuleId, `module.${string}`>

/** The interface scale the New UI shell set on its root (1 outside the shell). */
function shellScale(el: HTMLElement): number {
  const host = el.closest<HTMLElement>('[data-ui2]')
  const raw = host ? getComputedStyle(host).getPropertyValue('--ui2-scale').trim() : ''
  const n = Number(raw)
  return raw !== '' && Number.isFinite(n) && n > 0 ? n : 1
}

/** The size facts for this window before the layout has measured itself (the page's first frame). */
export function initialRunSize(): RunSize {
  const root = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-ui2]')
  const m = controlMetrics(window.innerWidth, window.innerHeight, root ? shellScale(root) : 1)
  return { compact: m.sizeClass.width === 'compact', short: m.stack !== 'none', barInTabs: m.barInTabs }
}

/** Metrics from the window and the shell's scale, re-read whenever this view changes size (a
 *  window resize or a scale change both do). Returns the scale too, for drag arithmetic. */
function useControlMetrics(): [React.RefObject<HTMLDivElement | null>, ControlMetrics, number, number] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [state, setState] = useState(() => ({ m: controlMetrics(window.innerWidth, window.innerHeight), scale: 1, width: window.innerWidth }))
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => {
      const scale = shellScale(el)
      const next = controlMetrics(window.innerWidth, window.innerHeight, scale)
      const width = window.innerWidth
      setState(prev => (JSON.stringify(prev.m) === JSON.stringify(next) && prev.scale === scale && prev.width === width ? prev : { m: next, scale, width }))
    }
    read()
    window.addEventListener('resize', read)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read)
    observer?.observe(el)
    return () => { window.removeEventListener('resize', read); observer?.disconnect() }
  }, [])
  return [ref, state.m, state.scale, state.width / state.scale]
}

/** A drag handle on a column edge: drags change that width for this machine, a double click puts
 *  the window size's own width back. `sign` is +1 when dragging right widens it. */
function WidthHandle({ id, sign, width, scale, onWidth, label }: {
  id: RunWidthId
  sign: 1 | -1
  width: number
  scale: number
  /** `save`: false while a drag is under way (kept on screen, stored on release). */
  onWidth(px: number | null, save?: boolean): void
  label: string
}) {
  // a drag that outlives the handle (Arrange opens, the view changes) ends with it
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    stop.current?.()
    const el = e.currentTarget
    const pointer = e.pointerId
    const startX = e.clientX
    let last = width
    try { el.setPointerCapture(pointer) } catch { /* the pointer is already gone */ }
    const move = (ev: PointerEvent) => { last = width + sign * (ev.clientX - startX) / scale; onWidth(last, false) }
    const end = (save: boolean) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      try { el.releasePointerCapture(pointer) } catch { /* released already */ }
      stop.current = null
      onWidth(save ? last : width, true)
    }
    const up = () => end(true)
    const cancel = () => end(false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    stop.current = () => end(false)
  }
  const { min, max } = RUN_WIDTH_LIMITS[id]
  const key = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16
    const by = e.key === 'ArrowRight' ? sign * step : e.key === 'ArrowLeft' ? -sign * step : 0
    if (by !== 0) { e.preventDefault(); onWidth(width + by) }
    else if (e.key === 'Home' || e.key === 'Delete') { e.preventDefault(); onWidth(null) }
  }
  return (
    <div
      className="ui2-control-width-handle"
      data-handle={id}
      data-testid={`ui2-control-width-${id}`}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      onPointerDown={down}
      onKeyDown={key}
      onDoubleClick={() => onWidth(null)}
    />
  )
}

function SideColumn({ side, api, modules, label, tabLabel = label, stack: fixedStack, fitStack = [], tail, frame }: {
  side: 'left' | 'right'
  api: ControlLayoutApi
  modules: ControlRunModules
  label: (id: ControlModuleId) => string
  /** A tab's word, when the module's name is too long for a tab. */
  tabLabel?: (id: ControlModuleId) => string
  /** The modules that share one tab stack (the rest stay open above it). */
  stack: readonly ControlModuleId[]
  /** With no `stack`: the lower modules that may share one tab stack, lowest last. Only as many
   *  share it as the column needs to fit without a scroll bar, and none when it fits (Owner 11-11). */
  fitStack?: readonly ControlModuleId[]
  /** Compact A keeps Console with the secondary cards in the scrolling left stack. */
  tail?: ReactNode
  frame: (p: ModulePlacement, hidden?: boolean) => ReactNode
}) {
  const [picked, setPicked] = useState<ControlModuleId | null>(null)
  const asideRef = useRef<HTMLDivElement>(null)
  // option B: the right column gives height back when what it holds is taller than it (columnTight.ts)
  const tight = useColumnTight(asideRef, side === 'right' && !api.arranging)
  const fitting = fixedStack.length === 0 && !api.arranging && fitStack.length > 1
  // the right column gives its padding back first (tight levels), then combines panels
  const stackLevel = useColumnStackLevel(asideRef, fitting, fitStack, side !== 'right' || tight >= MAX_TIGHT_LEVEL)
  const stack = fixedStack.length > 0 ? fixedStack : stackAtLevel(fitStack, stackLevel)
  const placements = api.columns(side)
  const ids = placements.map(p => p.id)
  const current = picked !== null && stack.includes(picked) ? picked : stack[0]
  const open = placements.filter(p => !stack.includes(p.id))
  let body: ReactNode
  if (api.arranging) {
    // in Arrange every module is open, in its frame, with its grip (WO-3308)
    body = <ArrangeColumn column={side} api={api} render={p => modules[p.id]} />
  } else if (stack.length < 2) {
    body = placements.map(p => frame(p))
  } else {
    const first = ids.indexOf(stack[0])
    body = (
      <>
        {open.filter(p => ids.indexOf(p.id) < first).map(p => frame(p))}
        <div className="ui2-control-stack" data-testid={`ui2-control-stack-${side}`}>
          <Segmented
            ariaLabel={label(stack[0])}
            value={current}
            options={stack.map(id => ({ value: id, label: tabLabel(id) }))}
            onChange={v => setPicked(v)}
            testId={`ui2-control-stack-tabs-${side}`}
          />
          {/* every module of the stack stays mounted: hiding one never stops what it does (3.2) */}
          {placements.filter(p => stack.includes(p.id)).map(p => frame(p, p.id !== current))}
        </div>
        {open.filter(p => ids.indexOf(p.id) > first).map(p => frame(p))}
      </>
    )
  }
  return (
    // P11-8: a plain column, not a landmark: each module inside is its own named region
    <div ref={asideRef} className={`control-col control-col-${side} ui2-control-col`} data-column={side} data-testid={`ui2-control-col-${side}`} data-tight={tight || undefined} data-stack-level={stackLevel || undefined}>
      <div className="control-col-scroll ui2-control-col-scroll">{body}{tail}</div>
    </div>
  )
}

/** Stable panel identity and one host for future placement/snapping. No movement gestures. */
function FloatingPanel({ id, className, locked, children, ...props }: {
  id: ControlModuleId | 'run'; className: string; locked?: boolean; children: ReactNode
  'data-folded'?: boolean; 'data-testid'?: string; 'aria-label'?: string; hidden?: boolean
}) {
  return <section {...props} className={className} data-panel-id={id} data-module={id} data-locked={locked || undefined}>{children}</section>
}

export function ControlRunLayout({ modules, hidden, api, machineId, onSizeChange }: {
  modules: ControlRunModules
  hidden: boolean
  /** The operator's layout (WO-3308). */
  api: ControlLayoutApi
  /** Whose dragged widths to keep. */
  machineId: string | null | undefined
  /** Told when the window's size class changes (the page folds left modules and places the
   *  machine bar by size). */
  onSizeChange?: (size: RunSize) => void
}) {
  const t = useText('ui2-control.wo3298')
  const [ref, base, scale, available] = useControlMetrics()
  const compact = base.sizeClass.width === 'compact'
  const short = base.stack !== 'none'
  const barInTabs = base.barInTabs
  useLayoutEffect(() => { onSizeChange?.({ compact, short, barInTabs }) }, [compact, short, barInTabs, onSizeChange])
  useLayoutEffect(() => {
    const root = ref.current
    const source = root?.querySelector<HTMLElement>('.control-program-source')
    if (!root) return
    const stopFontSubjects = observeControlFontSubjects(root)
    if (!source || typeof ResizeObserver === 'undefined') return stopFontSubjects
    // 11-09: state changes (connect, load, run) re-mount Console/Run/notes, so every
    // sync looks them up fresh and re-observes them; a stale element left the cube
    // positioned for the old Console height (cube hidden behind Console while running).
    const parts = () => ({
      source: root.querySelector<HTMLElement>('.control-program-source'),
      stage: root.querySelector<HTMLElement>('.control-preview-stage'),
      display: root.querySelector<HTMLElement>('.ui2-control-display'),
      cube: root.querySelector<HTMLElement>('.ui2-control-preview-cube'),
      progress: root.querySelector<HTMLElement>('.control-transport'),
      run: root.querySelector<HTMLElement>('.ui2-control-run-section'),
      consolePanel: root.querySelector<HTMLElement>('.ui2-control-centre .control-console-panel'),
      notes: root.querySelector<HTMLElement>('.ui2-control-preview-notes'),
    })
    // Ancestor :has() rules make any inserted clock/log row invalidate this
    // whole Control tree. Publish only the presence facts those rules need,
    // using the existing discovery observer, without reading layout.
    function syncPresence() {
      const p = parts()
      const flag = (el: HTMLElement | null, name: string, on: boolean) => {
        if (el && el.hasAttribute(name) !== on) el.toggleAttribute(name, on)
      }
      flag(root, 'data-preview-notes', !!p.notes?.children.length)
      // Compact layouts put Console in the left column, outside the geometry
      // measurement's centre-only consolePanel above.
      flag(root, 'data-console-expanded', !!root!.querySelector('.control-console-panel:not(.control-console-collapsed)'))
      flag(p.stage, 'data-preview-overlay', !!p.stage?.querySelector(':scope > .control-overlay-card'))
      flag(p.display, 'data-toolchange', !!p.display?.querySelector('[data-testid="control-toolchange-card"]'))
      flag(p.display, 'data-load-menu', !!p.display?.querySelector('.control-load-menu'))
    }
    const observed = new Set<Element>()
    const measured = new Map<Element, number>()
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const box = entry.borderBoxSize?.[0]
        measured.set(entry.target, box ? Math.round(box.blockSize) : (entry.target as HTMLElement).offsetHeight)
      }
      sync()
    })
    function sync() {
      const p = parts()
      // ResizeObserver already measured these border boxes during layout.
      // Reading offsetHeight in a run-start rAF forced that pending cascade
      // synchronously, before the browser could finish the DRO frame.
      const height = (el: HTMLElement | null) => el ? measured.get(el) ?? 0 : 0
      const heights = {
        '--control-load-height': height(p.source),
        '--control-progress-height': height(p.progress),
        '--control-notes-height': height(p.notes),
        '--control-run-height': height(p.run),
        '--control-console-height': height(p.consolePanel),
        '--control-below-cube-height': height(p.consolePanel ?? p.run),
        '--control-cube-height': height(p.cube),
      }
      // An inherited root variable invalidates every card and listing row.
      // Keep the same measurements on only their CSS consumers instead.
      const targets = {
        '--control-load-height': '.ui2-control-gcode-toggle',
        '--control-progress-height': '.ui2-control-preview-cube, .ui2-control-display, .ui2-control-preview-notes, .control-col-left, .control-program-listing-area, .control-preview-wrap > .kit-showcard',
        '--control-notes-height': '.control-col-left',
        '--control-run-height': '.ui2-control-display, .control-program-listing-area',
        '--control-console-height': '.ui2-control-display, .control-transport, .ui2-console-height-handle',
        '--control-below-cube-height': '.ui2-control-preview-cube, .control-preview-wrap > .kit-showcard, .ui2-control-display',
        '--control-cube-height': '.ui2-control-display',
      }
      for (const name of Object.keys(heights) as Array<keyof typeof heights>) {
        const value = `${heights[name]}px`
        for (const target of root!.querySelectorAll<HTMLElement>(targets[name])) {
          if (target.style.getPropertyValue(name) !== value) target.style.setProperty(name, value)
        }
      }
      const inputs = new Set([p.source, p.progress, p.notes, p.run, p.consolePanel, p.cube])
      for (const el of observed) if (!inputs.has(el as HTMLElement)) {
        observer.unobserve(el)
        observed.delete(el)
        measured.delete(el)
      }
      for (const el of inputs) if (el && !observed.has(el)) {
        observed.add(el)
        observer.observe(el, { box: 'border-box' })
      }
    }
    syncPresence()
    sync()
    const mutations = new MutationObserver(records => {
      // Size changes are observed above. Only elements need discovery;
      // replacing a numeric text node does not replace a measured part.
      if (!records.some(record => [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1))) return
      syncPresence()
      sync()
    })
    mutations.observe(root, { childList: true, subtree: true })
    return () => { observer.disconnect(); mutations.disconnect(); stopFontSubjects() }
  }, [ref])
  useFitText(ref)
  const key = machineKey(machineId)
  const dragged = useControlRunWidths(s => s.machines[key])
  const setWidth = useControlRunWidths(s => s.setWidth)
  const [gcodeOpen, setGcodeOpen] = useState(false)
  const label = (id: ControlModuleId) => t(MODULE_LABEL[id])
  // the operator's widths, held inside what this window can give (the preview stays the largest)
  const m: ControlMetrics = compact ? base : {
    ...base,
    ...fitRunWidths({
      left: clampRunWidth('left', dragged?.left ?? base.left),
      right: clampRunWidth('right', dragged?.right ?? base.right),
      gcode: clampRunWidth('gcode', dragged?.gcode ?? base.gcode),
    }, base, available),
  }
  const rightIds = api.columns('right').map(p => p.id)
  const stack = m.stack === 'all' ? rightIds : m.stack === 'belowJog' ? rightIds.slice(1) : []
  // Small screens (Owner 11-11): on a short window a column combines its lowest panels into tabs
  // only when they would otherwise scroll (measured). Jog, Machine and Position always stay open.
  const leftIds = api.columns('left').map(p => p.id)
  const rightFit = m.fitStack && stack.length === 0 ? rightIds.slice(1) : []
  const leftFit = m.fitStack ? leftIds.slice(2) : []
  const centre = api.columns('centre')
  const frame = (p: ModulePlacement, hiddenInStack = false) => (
    <FloatingPanel key={p.id} id={p.id} className="ui2-control-module" data-folded={p.folded || undefined}
      data-testid={`ui2-control-module-${p.id}`} aria-label={label(p.id)} hidden={hiddenInStack}>
      {modules[p.id]}
    </FloatingPanel>
  )
  // One locked Run section, outside every fold and scrolling column.
  const run = <FloatingPanel id="run" className="ui2-control-run-section" locked>{modules.run}</FloatingPanel>
  const centreItem = (p: ModulePlacement) => {
    if (p.id === 'program') {
      return (
        <Fragment key={p.id}>
          <FloatingPanel id="program" className="ui2-control-contents">{modules.program}</FloatingPanel>
          {run}
        </Fragment>
      )
    }
    if (p.id === 'console') return compact ? null : <FloatingPanel key={p.id} id="console" className="ui2-control-contents">{modules.console}</FloatingPanel>
    // any other module the operator put in the centre: framed, full width, under the console
    return <div key={p.id} className="ui2-control-centre-extra">{frame(p)}</div>
  }
  const vars = {
    '--ui2c-left': `${m.left}px`,
    '--ui2c-right': `${m.right}px`,
    '--ui2c-gcode': `${m.gcode}px`,
  } as CSSProperties
  const handle = (id: RunWidthId, sign: 1 | -1) => (
    <WidthHandle id={id} sign={sign} width={m[id]} scale={scale} label={t(`resize.${id}`)}
      onWidth={(px, save) => setWidth(key, id, px === null ? null : clampRunWidth(id, px), save)} />
  )
  return (
    <div
      ref={ref}
      className="control-columns ui2-control-run ui2-control-floating"
      data-floating="true"
      data-testid="ui2-control-run"
      data-layout={api.layout.id}
      data-arranging={api.arranging || undefined}
      data-ui2-width={m.sizeClass.width}
      data-ui2-short={m.sizeClass.short}
      data-gcode-drawer={m.gcodeDrawer}
      data-bar-in-tabs={m.barInTabs || undefined}
      data-gcode-open={m.gcodeDrawer && gcodeOpen}
      style={vars}
      hidden={hidden}
    >
      <SideColumn side="left" api={api} modules={modules} label={label} stack={[]} fitStack={leftFit} frame={frame}
        tail={compact && centre.some(p => p.id === 'console')
          ? <FloatingPanel id="console" className="ui2-control-contents">{modules.console}</FloatingPanel> : undefined} />
      {/* The Program module's parts (bar, preview, list, progress) are grid items of this column,
          so the Run section and the console place against them without a wrapper. */}
      <section className="control-col control-col-main ui2-control-centre" data-column="centre" data-testid="ui2-control-col-centre" aria-label={label('program')}>
        {m.gcodeDrawer && (
          <div className="ui2-control-gcode-toggle" data-tooltip={t('gcodeList')}>
            <Button kind="latched" form="small" label={t('gcodeShort')} on={gcodeOpen} onToggle={setGcodeOpen} testId="ui2-control-gcode-toggle" />
          </div>
        )}
        {centre.map(centreItem)}
        {!m.gcodeDrawer && handle('gcode', -1)}
      </section>
      <SideColumn side="right" api={api} modules={modules} label={label} tabLabel={id => (id === 'spindle' ? t('tab.spindle') : label(id))} stack={stack} fitStack={rightFit} frame={frame} />
      {!compact && handle('left', 1)}
      {!compact && handle('right', -1)}
      {api.arranging && (
        <div className="ui2-control-arrange-window" data-testid="ui2-control-arrange-window">
          <ArrangeWindow api={api} machine={key} />
        </div>
      )}
    </div>
  )
}
