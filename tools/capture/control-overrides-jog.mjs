#!/usr/bin/env node
// 11-19 (owner: "the Overrides text is too large, and narrowing the column that holds Jog makes the
// text overlap"): real-app Control, simulator connected and homed, 1680x979 DPR 1, the right (Jog)
// column at its window width and dragged to its narrowest (RUN_WIDTH_LIMITS.right.min). Writes
// <prefix>-default.png, <prefix>-narrowest.png and <prefix>-facts.json (overlaps inside the column).
//   node tools/capture/control-overrides-jog.mjs <out-prefix>      (needs Vite on BASE_URL or :5199)
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
const out = process.argv[2] || 'control-overrides-jog'
const base = process.env.BASE_URL || 'http://127.0.0.1:5199/'
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined })
const p = await b.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
await p.goto(`${base}?newui=1`, { waitUntil: 'domcontentloaded', timeout: 180000 })
await p.waitForFunction(() => window.__camStore, null, { timeout: 180000 })
await p.waitForTimeout(2500)
await p.keyboard.press('Escape')
await p.evaluate(() => { try { localStorage.setItem('liencam.ui2.theme', 'dark') } catch {} })
// The owner's board profile: LienCNC V2, no coolant, the vacuum on M7, six macros, a program loaded
await p.evaluate(async () => {
  const { createLienCncMachine } = await import('/src/lib/machine/liencncSeed.ts')
  const s = window.__camStore
  const m = { ...createLienCncMachine(), coolantCapability: { mist: false, flood: false, vacuum: { onCode: 'M7' } } }
  s.setState({ machineLibrary: [...s.getState().machineLibrary.filter(x => x.id !== m.id), m], machineChoiceRequired: false })
  s.getState().setProjectMachine(m)
})
await p.getByTestId('ui2-tab-control').click()
await p.getByTestId('control-kind-select').selectOption('simulator')
await p.getByTestId('control-connect').click()
await p.getByTestId('control-disconnect').waitFor()
if (/CLEAR/.test(await p.getByTestId('control-estop').innerText())) await p.getByTestId('control-estop').click()
await p.getByTestId('control-home').click()
await p.locator('[data-testid="control-homed-led"].control-led-ok').waitFor({ timeout: 60000 })
await p.evaluate(async () => {
  const { useMachineActions } = await import('/src/store/machineActionsStore.ts')
  const { controlMachine } = await import('/src/store/index.ts')
  const id = controlMachine(window.__camStore.getState()).id
  for (const label of ['Clamp pause', 'Park 1', 'Park 2', 'Park 3', 'Park 4', 'Tool change'])
    useMachineActions.getState().addCustom(id, { id: `cap-${label}`, label, color: 'cyan', lines: ['G4 P0'] })
})
// The owner's jog step at the board: 50 mm (the widest readout in the pad's middle)
await p.getByTestId('control-jog-step-select').selectOption('50').catch(() => {})
await p.getByTestId('control-file-input').setInputFiles('examples/gcode/02-toe-clamps-uccnc.nc')
await p.mouse.move(0, 0)
await p.waitForTimeout(800)

/** Text boxes inside the right column that overlap one another or spill out of their own row. */
const measure = () => p.evaluate(() => {
  const col = document.querySelector('[data-module="overrides"]')?.closest('.ui2-control-col, [data-column], aside, section')?.parentElement
  const right = document.querySelector('[data-testid="ui2-control-width-right"]')
  const mods = [...document.querySelectorAll('[data-module="jog"], [data-module="overrides"], [data-module="spindle"], [data-module="macros"]')]
  const leaves = mods.flatMap(m => [...m.querySelectorAll('*')].filter(el => el.children.length === 0 && (el.textContent ?? '').trim() && el.getClientRects().length))
  const boxes = leaves.map(el => ({ el, r: el.getBoundingClientRect(), t: el.textContent.trim().slice(0, 24) }))
  const overlaps = []
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i].r, c = boxes[j].r
    const x = Math.min(a.right, c.right) - Math.max(a.left, c.left), y = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top)
    if (x > 1 && y > 1 && !boxes[i].el.contains(boxes[j].el) && !boxes[j].el.contains(boxes[i].el)) overlaps.push(`${boxes[i].t} x ${boxes[j].t}`)
  }
  const spills = boxes.filter(({ el }) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis').map(b => b.t)
  const wrapped = boxes.filter(({ el, r }) => { const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.3; return r.height > lh * 1.6 && el.closest('[data-module="overrides"]') }).map(b => b.t)
  const ovr = document.querySelector('[data-module="overrides"]')
  const fontOf = el => { const c = getComputedStyle(el); return `${c.fontSize} ${c.fontWeight} ${c.fontFamily.split(',')[0]}` }
  const fonts = Object.fromEntries(['.control-field-label', '.control-ovr-step', '.control-ovr-seg', '.control-ovr-value-input', '.control-ovr-percent', '.control-ovr-note, .control-field-note']
    .map(sel => { const el = ovr?.querySelector(sel); return [sel, el ? fontOf(el) : null] }))
  const rows = [...(ovr?.querySelectorAll('.control-ovr-row') ?? [])].map(r => Math.round(r.getBoundingClientRect().height))
  const clipped = [...document.querySelectorAll('[data-module] button')].filter(el => el.closest('[data-module="jog"],[data-module="overrides"],[data-module="spindle"],[data-module="macros"]') && el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map(el => el.textContent.trim().slice(0, 20))
  const shortened = [...document.querySelectorAll('[data-module="macros"] .control-macro-name')].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => { const b = el.closest('button'); const cs = getComputedStyle(b); return `${el.textContent.trim()} name ${el.clientWidth}/${el.scrollWidth} btn ${b.clientWidth} fs ${cs.fontSize} pad ${cs.paddingLeft} ls ${getComputedStyle(el).letterSpacing} ff ${getComputedStyle(el).fontFamily.split(',')[0]} w ${getComputedStyle(el).fontWeight} kids ${b.children.length}` })
  const programActions = [...document.querySelectorAll('[data-testid="control-macro-program-actions"] button')].map(b => ({ t: b.textContent.trim(), cls: b.className, parent: b.parentElement.className, fs: getComputedStyle(b).fontSize, sw: b.scrollWidth, cw: b.clientWidth }))
  const scrollers = [...document.querySelectorAll('*')].filter(el => { const cs = getComputedStyle(el); return /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.querySelector('[data-module="macros"]') }).map(el => ({ cls: el.className.toString().slice(0, 40), over: el.scrollHeight - el.clientHeight }))
  const macros = document.querySelector('[data-module="macros"]')?.getBoundingClientRect()
  const vac = document.querySelector('[data-testid="control-vacuum"]')
  const vr = vac?.getBoundingClientRect(), vi = vac?.querySelector('svg')?.getBoundingClientRect()
  const range = vac ? document.createRange() : null; if (vac) range.selectNodeContents(vac)
  const content = range?.getBoundingClientRect()
  const vacuum = vr && content ? { left: Math.round(content.left - vr.left), right: Math.round(vr.right - content.right), iconInside: vi ? vi.left >= vr.left + 2 : null } : null
  const pad = document.querySelector('.control-jog-pad'), ro = document.querySelector('.control-jog-step-readout')
  const padFacts = pad && ro ? { pad: Math.round(pad.getBoundingClientRect().width), readout: ro.getBoundingClientRect().toJSON(), fs: getComputedStyle(ro).fontSize, labels: [...pad.querySelectorAll('.control-jog-label')].map(l => [l.textContent, Math.round(l.getBoundingClientRect().left), Math.round(l.getBoundingClientRect().right)]) } : null
  return { padFacts, rightWidth: right?.getAttribute('aria-valuenow'), overlaps, spills, wrapped, fonts, rows, clipped, scrollers, shortened, programActions, macrosBottom: macros ? Math.round(macros.bottom) : null, window: innerHeight, vacuum }
})
const facts = {}
facts.default = await measure()
await p.screenshot({ path: `${out}-default.png` })
const handle = p.getByTestId('ui2-control-width-right')
await handle.focus()
const sign = await handle.evaluate(el => el.getBoundingClientRect().left < window.innerWidth / 2 ? 1 : -1)
for (let i = 0; i < 20; i++) await p.keyboard.press(sign > 0 ? 'Shift+ArrowLeft' : 'Shift+ArrowRight')
await p.mouse.move(0, 0)
await p.waitForTimeout(600)
facts.narrowest = await measure()
await p.screenshot({ path: `${out}-narrowest.png` })
await handle.focus(); await p.keyboard.press('Home')
writeFileSync(`${out}-facts.json`, JSON.stringify(facts, null, 1))
console.log(JSON.stringify(facts, null, 1))
await b.close()
