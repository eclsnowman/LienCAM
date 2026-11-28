// Paint bounds for peer Control surfaces. Canvas, structural containers and
// ancestor/child containment are intentional, and are not peer collisions.
export function controlFloatingGeometry() {
  const root = document.querySelector('[data-testid="ui2-control-run"]')
  const q = selector => root.querySelector(selector)
  const box = el => {
    const r = el.getBoundingClientRect()
    return {x:r.x, y:r.y, right:r.right, bottom:r.bottom, width:r.width, height:r.height}
  }
  const paintedBox = el => {
    if (!el.matches('.control-preview-empty')) return box(el)
    // Empty-state text paints independently of its transparent overlay host.
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = range.getBoundingClientRect()
    return {x:r.x, y:r.y, right:r.right, bottom:r.bottom, width:r.width, height:r.height}
  }
  const clipped = el => {
    if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') return null
    const r = paintedBox(el)
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (s.display === 'contents') continue
      const b = box(p)
      if (/auto|scroll|hidden|clip/.test(s.overflowX)) { r.x=Math.max(r.x,b.x); r.right=Math.min(r.right,b.right) }
      if (/auto|scroll|hidden|clip/.test(s.overflowY)) { r.y=Math.max(r.y,b.y); r.bottom=Math.min(r.bottom,b.bottom) }
    }
    r.x=Math.max(r.x,0); r.y=Math.max(r.y,0)
    r.right=Math.min(r.right,innerWidth); r.bottom=Math.min(r.bottom,innerHeight)
    r.width=r.right-r.x; r.height=r.bottom-r.y
    return r.width > .5 && r.height > .5 ? r : null
  }
  const selectors = [
    '.ui2-control-module', '.ui2-control-run-section', '.control-program-source',
    '.control-gcode-list', '.control-console-panel', '.control-transport',
    '.control-preview-empty', '.control-connect-error',
    '.control-program-details', '.control-program-actions > *', '.ui2-control-preview-cube', '.ui2-control-layer-row > *', '.ui2-control-preview-rail',
    '.ui2-control-preview-notes > *', '[data-testid="control-preview-show"]',
    '.ui2-control-gcode-toggle', '[data-testid="ui2-control-stack-tabs-right"]',
  ]
  const surfaces = [...new Set(selectors.flatMap(s=>[...root.querySelectorAll(s)]))]
    .map(el=>({el, id:el.dataset.testid || el.dataset.module || el.className, box:clipped(el)}))
    .filter(s=>s.box)
  const collisions = []
  let pairs = 0
  for (let i=0;i<surfaces.length;i++) for (let j=i+1;j<surfaces.length;j++) {
    const a=surfaces[i], b=surfaces[j]
    if (a.el.contains(b.el) || b.el.contains(a.el)) continue
    pairs++
    const width=Math.min(a.box.right,b.box.right)-Math.max(a.box.x,b.box.x)
    const height=Math.min(a.box.bottom,b.box.bottom)-Math.max(a.box.y,b.box.y)
    if (width>.5 && height>.5) collisions.push({a:a.id,b:b.id,width,height})
  }
  const scale=Number(getComputedStyle(root.closest('[data-ui2]')).getPropertyValue('--ui2-scale')) || 1
  const gap=8*scale, gaps=[]
  const add=(id,actual)=>gaps.push({id,screenPx:actual,logicalPx:actual/scale,pass:Math.abs(actual-gap)<=1})
  const left=box(q('.control-col-left')), right=box(q('.control-col-right'))
  const progress=box(q('.control-transport'))
  const cube=box(q('.ui2-control-preview-cube')), row=box(q('.ui2-control-layer-row'))
  const rail=box(q('.ui2-control-preview-rail')), run=box(q('.ui2-control-run-section'))
  const listing=q('.control-gcode-list'), consolePanel=q('.control-console-panel')
  add('left edge',left.x); add('right edge',innerWidth-right.right)
  add('below machine bar',left.y-box(q('.control-preview-wrap canvas')).y)
  add('bottom edge',innerHeight-progress.bottom)
  add('left to centre',progress.x-left.right); add('centre to right',right.x-progress.right)
  // Owner 11-09: cube lower-left of the canvas, 8 px right of the left cards and 8 px above Console/Run.
  add('left cards to cube',cube.x-left.right)
  add('left cards to top row',row.x-left.right)
  const centreConsole=q('.ui2-control-centre .control-console-panel'), below=centreConsole && centreConsole.getClientRects().length ? centreConsole : q('.ui2-control-run-section')
  if (below) add('cube to Console/Run below it',box(below).y-cube.bottom)
  // Owner 11-09 9:01 AM CT: Show shares the cube baseline at the inside canvas corner.
  const show=q('[data-testid="control-preview-show"]')
  if (show) {
    const bounds=box(show)
    add('Show to Console/Run below it',box(below).y-bounds.bottom)
    add('Show to listing/Run on its right',(root.dataset.gcodeDrawer==='true' ? right.x : box(listing).x)-bounds.right)
  }
  // Owner 2026-11-10: reserve a horizontal gap; the rail starts level with Load.
  add('top row to camera rail',rail.x-row.right)
  const railTop=rail.y-box(q('[data-testid="control-load-menu"]')).y
  gaps.push({id:'camera rail top alignment',screenPx:railTop,logicalPx:railTop/scale,pass:Math.abs(railTop)<=1})
  const top=box(q('.control-preview-wrap canvas')).y
  add('top row below machine bar',row.y-top)
  const actions=q('.control-program-actions')
  if (actions && actions.getClientRects().length && root.dataset.ui2Width!=='compact') {
    add('actions top alignment',box(actions).y-row.y+gap)
    add('actions right alignment',row.right-box(actions).right+gap)
  }
  add('Run to progress',progress.y-run.bottom)
  for (const side of ['left','right']) {
    const cards=[...q(`.control-col-${side} .ui2-control-col-scroll`).children].filter(el=>el.getClientRects().length && box(el).height>0)
    for (let i=1;i<cards.length;i++) add(`${side}: ${cards[i-1].dataset.module} to ${cards[i].dataset.module}`,box(cards[i]).y-box(cards[i-1]).bottom)
  }
  if (root.dataset.gcodeDrawer!=='true') {
    add('listing below machine bar',box(listing).y-top)
    add('top row/rail to listing',box(listing).x-rail.right)
    add('listing to Run',run.y-box(listing).bottom)
    add('Console to Run',run.x-box(consolePanel).right)
    add('Console to progress',progress.y-box(consolePanel).bottom)
  }
  const items=[...q('.ui2-control-layer-row').children].filter(el=>el.getClientRects().length)
  const chips=items.filter(el=>el.matches('.control-load-menu-anchor, .ui2-control-grid-frame, .control-intended-stock-card')).map(box)
  for(let i=1;i<chips.length;i++) add(`display item ${i-1} to ${i}`, Math.abs(chips[i].y-chips[i-1].y)<1 ? chips[i].x-chips[i-1].right : chips[i].y-chips[i-1].bottom)
  const load=q('[data-testid="control-load-menu"]')?.closest('.control-load-menu-anchor')
  const notes=q('.control-setup-notes-anchor')
  if (load && notes) add('Load to notes',box(notes).x-box(load).right)
  return {scale, pairs, surfaces:surfaces.map(({id,box})=>({id,box})), collisions, gaps,
    topStockReadoutAbsent:!q('[data-testid="program-preview-intended-stock"]'),
    chipHeights:chips.map(b=>b.height),
  }
}
