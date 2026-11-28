#!/usr/bin/env node
// 11-19 (owner: "That's hanging off the right side"): the "Choose a machine for this project" card at
// app open, real app, DPR 1, at 1680x979 (pill as drawn), 1680x979 with the pill where the owner's sat
// (x 1463.6), and 1280x800. Writes <prefix>-<case>.png and prints the card's box.
//   node tools/capture/machine-choice-window.mjs <out-prefix>      (needs Vite on BASE_URL or :5199)
import { chromium } from 'playwright'
const out = process.argv[2] || 'machine-choice-window'
const base = process.env.BASE_URL || 'http://127.0.0.1:5199/'
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined })
const p = await b.newPage({ viewport: { width: 1680, height: 979 }, deviceScaleFactor: 1 })
await p.goto(`${base}?newui=1`, { waitUntil: 'domcontentloaded', timeout: 180000 })
await p.waitForFunction(() => window.__camStore, null, { timeout: 180000 })
await p.waitForTimeout(2500)
await p.keyboard.press('Escape')
for (const [name, w, h, pillLeft] of [['1680x979', 1680, 979, null], ['1680x979-pill-left', 1680, 979, 1463.6], ['1280x800', 1280, 800, null]]) {
  await p.setViewportSize({ width: w, height: h })
  await p.evaluate(async () => {
    const { useCamStore } = await import('/src/store/index.ts')
    const s = useCamStore.getState(), base = s.project.machine
    useCamStore.setState({ workspace: 'cam', appSettings: { ...s.appSettings, defaultMachineId: null },
      machineLibrary: [...s.machineLibrary.filter(m => !m.id.startsWith('cap-')), { ...base, id: 'cap-a', name: 'LienCNC V2' }, { ...base, id: 'cap-b', name: 'Shop router' }],
      project: { ...s.project, machine: { ...base, id: 'default-machine' } }, machineChoiceRequired: true })
  })
  await p.getByTestId('machine-choice-card').waitFor()
  // the pill moved to where the owner's sat, after the card is up (the app bar re-flowing under it)
  await p.evaluate((x) => {
    const pill = document.querySelector('[data-testid="machine-pill"]')
    pill.style.left = ''
    if (x !== null) pill.style.left = `${x - pill.getBoundingClientRect().left}px`
  }, pillLeft)
  await p.mouse.move(0, h - 1)
  await p.waitForTimeout(400)
  const r = await p.getByTestId('machine-choice-card').evaluate(el => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10, window: innerWidth } })
  console.log(name, JSON.stringify(r))
  await p.screenshot({ path: `${out}-${name}.png` })
}
await b.close()
