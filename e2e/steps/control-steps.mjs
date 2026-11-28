// Step 9: the Control page on the built-in simulator - connect, home, set work
// zero, load the posted file, CYCLE START, Feed Hold, jog, resume, run to the end.
import path from 'node:path'
import { assert, waitUntil } from '../lib/harness.mjs'
import { MACHINE } from './setup-steps.mjs'
import { camConsole } from '../lib/app.mjs'

// Work zero on the table: machine X/Y/Z where G54 0,0,0 goes (the machine homes to 0 at the max end).
// X -450: the setup's parts sit side by side (Link part places beside, #1121), so the program runs
// to work X ~333; -300 left it 33 mm past the 0 end of the 610 mm travel ("PARTLY OUTSIDE").
const WORK_ZERO = { X: -450, Y: -225, Z: -60 }

const text = (page, id) => page.getByTestId(id).innerText()
const value = (page, id) => page.getByTestId(id).inputValue()

async function dro(page, kind) {
  return Promise.all(['x', 'y', 'z'].map(async (a) => Number(await value(page, `control-dro-${kind}-${a}`))))
}

/** The manual machine's first CYCLE START asks the operator to fit the first
 * tool. Work zero was set above with that simulated tool; answer the prompt
 * with the next CYCLE START, just as at a later manual tool change. */
export async function startSimulatorProgram(journey) {
  const page = journey.page
  assert(await page.getByTestId('control-kind-select').inputValue() === 'simulator', 'the journey must run on the simulator')
  await page.getByTestId('control-cyclestart').click()
  const started = await waitUntil(async () => {
    if (/Running/i.test(await text(page, 'control-state-chip'))) return 'running'
    const prompt = await text(page, 'control-console')
    return /T\d+ on line \d+: fit T\d+, set its Z zero, then press CYCLE START\./.test(prompt) ? prompt : false
  }, { timeout: 30_000, what: 'the program to run or ask for its first tool' })
  if (started !== 'running') {
    journey.log(`CONTROL first-tool prompt: ${started.replace(/\s+/g, ' ')}`)
    await page.getByTestId('control-cyclestart').click()
  }
  await waitUntil(async () => /Running/i.test(await text(page, 'control-state-chip')), { timeout: 30_000, what: 'the program to start running' })
}

/** One look at the running program (step 9). Returns true once it has run to the end.
 * A manual tool change on a machine with no tool setter stops for that tool's own Z zero
 * ("Held for a tool change - fit T2, set its G54 Z zero, then press CYCLE START.", or the
 * first-tool form "T2 on line N: fit T2, set its Z zero, ..."); CYCLE START stays dark until
 * it is set. The simulated tool is the same length, so its Z zero is the work surface: move Z
 * back there with a typed move, prove it, press Z ZERO, then CYCLE START. The typed move ends
 * the hold as a kept stop, so the chip can read Idle by then: CYCLE START is pressed as soon
 * as it lights, whatever the chip says. Each answered hold is keyed on the Run bar's move
 * number ("123/1970 moves"); console text can fold or repeat, so it only names the tool.
 * `run` carries { programPauses, toolChanges, answeredMove } between looks. */
export async function runTick(page, journey, run) {
  if (/Cycle complete/i.test(await text(page, 'control-next-action')) || /\b100% time|\(100%\)/.test(await text(page, 'control-progress-text'))) return true
  const cycleStart = page.getByTestId('control-cyclestart')
  const consoleNow = await text(page, 'control-console').catch(() => '')
  const asks = [...consoleNow.matchAll(/(?:T(\d+) on line (\d+): fit T\d+|Held for a tool change - fit T(\d+)), set its (?:G5\d )?Z zero, then press CYCLE START\./g)]
  const ask = asks.at(-1)
  const heldAt = (await text(page, 'control-progress-text').catch(() => '')).match(/(\d+)\s*\/\s*\d+\s*moves/)?.[1] ?? null
  if (ask && heldAt !== null && heldAt !== run.answeredMove && /Hold|Paused|Tool/i.test(await text(page, 'control-state-chip'))
    && !(await cycleStart.isEnabled())) {
    run.answeredMove = heldAt
    run.toolChanges += 1
    const tool = ask[1] ?? ask[3]
    // A failure in here ends the run: the hold is already counted as answered, so a retry
    // would only spin until the run's time-out and hide the reason.
    try {
      journey.log(`CONTROL tool change ${run.toolChanges}: T${tool} held at move ${heldAt}; setting its Z zero at machine Z ${WORK_ZERO.Z}`)
      if (run.toolChanges === 1) await journey.shot('step-09c-tool-change-zero')
      // A Z zero at any other height would shift the whole cut, so prove Z before zeroing.
      const mdi = page.getByTestId('control-mdi-input')
      assert(await mdi.isEnabled().catch(() => false), `T${tool}'s tool change: typed moves are closed at this hold, so Z cannot be put back on the work surface`)
      await mdi.fill(`G53 G0 Z${WORK_ZERO.Z}`)
      await mdi.press('Enter')
      await waitUntil(async () => Math.abs((await dro(page, 'machine'))[2] - WORK_ZERO.Z) < 0.01,
        { timeout: 60_000, what: `Z to reach the work surface (machine Z ${WORK_ZERO.Z}) for T${tool}'s Z zero` })
      const zNow = (await dro(page, 'machine'))[2]
      assert(Math.abs(zNow - WORK_ZERO.Z) < 0.01, `T${tool}'s Z zero: machine Z reads ${zNow}, not ${WORK_ZERO.Z}`)
      await page.getByTestId('control-zero-z').click()
      await waitUntil(() => cycleStart.isEnabled(), { timeout: 15_000, what: `CYCLE START to light after T${tool}'s Z ZERO` })
      journey.log(`CONTROL T${tool}'s Z zero set (chip ${await text(page, 'control-state-chip')}); pressing CYCLE START to resume`)
      await cycleStart.click()
      await waitUntil(async () => /Running/i.test(await text(page, 'control-state-chip'))
        || /Cycle complete/i.test(await text(page, 'control-next-action')),
        { timeout: 30_000, what: `CYCLE START to resume the program after T${tool}'s Z zero` })
    } catch (error) { run.failed = error; return true }
    return false
  }
  // The posted program pauses itself (M0) at a tool change that needs no new Z zero; the
  // operator changes the tool and presses CYCLE START. Each pause is logged with where it stopped.
  if (/Hold/i.test(await text(page, 'control-state-chip')) && await cycleStart.isEnabled()) {
    run.programPauses += 1
    journey.log(`CONTROL the program held itself (${run.programPauses}) at ${await text(page, 'control-progress-text')} | ${await text(page, 'control-next-action')}; pressing CYCLE START (tool change)`)
    if (run.programPauses === 1) await journey.shot('step-09d-program-pause')
    await cycleStart.click()
    await page.waitForTimeout(2_000)
  }
  return false
}

/** STEP 9 */
export async function runOnSimulator(ctx) {
  const { journey } = ctx
  const page = journey.page
  const file = ctx.data.grblFile
  assert(file, 'no GRBL file was posted in step 8 to load')

  await page.getByTestId('ui2-tab-control').click()
  await page.getByTestId('control-view-main').click()
  const kinds = await page.getByTestId('control-kind-select').locator('option').evaluateAll((os) => os.map((o) => o.value))
  assert(kinds.includes('simulator'), `the connection list offers no simulator: ${kinds.join(', ')}`)
  await page.getByTestId('control-kind-select').selectOption('simulator')
  await page.getByTestId('control-connect').click()
  await waitUntil(async () => /Disconnect/i.test(await text(page, 'control-connect').catch(() => '')) || !/Not connected/i.test(await text(page, 'control-state-chip')),
    { timeout: 30_000, what: 'the simulator to connect' })
  journey.log(`CONTROL connected: ${await text(page, 'control-state-chip')} | ${await text(page, 'control-next-action')}`)

  // A fresh connection starts with the software stop latched; CLEAR resets it.
  if (/latched|CLEAR/i.test(await text(page, 'control-next-action'))) {
    await page.getByTestId('control-estop').click()
    await page.waitForTimeout(1_000)
  }
  await waitUntil(() => page.getByTestId('control-home').isEnabled(), { timeout: 15_000, what: 'Home All to be available' })
  await page.getByTestId('control-home').click()
  await waitUntil(async () => (await dro(page, 'machine')).every((v) => Number.isFinite(v)) && !/No machine datum|Not homed/i.test(await text(page, 'control-next-action')),
    { timeout: 120_000, what: 'homing to finish' })
  const homed = await dro(page, 'machine')
  journey.log(`CONTROL homed at machine ${homed.join(', ')}`)
  assert(homed.every((v) => Math.abs(v) < 0.01), `after Home All the machine DRO reads ${homed.join(', ')}; this machine homes to 0 at the max end`)

  // Work zero: move there with MDI, then Zero all (G54).
  const mdi = page.getByTestId('control-mdi-input')
  await mdi.fill(`G53 G0 X${WORK_ZERO.X} Y${WORK_ZERO.Y} Z${WORK_ZERO.Z}`)
  await mdi.press('Enter')
  await waitUntil(async () => {
    const m = await dro(page, 'machine')
    return Math.abs(m[0] - WORK_ZERO.X) < 0.01 && Math.abs(m[1] - WORK_ZERO.Y) < 0.01 && Math.abs(m[2] - WORK_ZERO.Z) < 0.01
  }, { timeout: 120_000, what: 'the MDI move to the work-zero spot' })
  await page.getByTestId('control-zero-all').click()
  await waitUntil(async () => (await dro(page, 'work')).every((v) => Math.abs(v) < 0.01), { timeout: 10_000, what: 'the work DRO to read 0,0,0 after Zero all' })
  journey.log(`CONTROL G54 set at machine ${WORK_ZERO.X}, ${WORK_ZERO.Y}, ${WORK_ZERO.Z}`)

  // Load the posted file through Open file...
  await page.getByTestId('control-load-menu').click()
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10_000 }),
    page.getByTestId('control-open-file').click(),
  ])
  journey.log(`FILE-DIALOG answer ${file}`)
  await chooser.setFiles(file)
  await waitUntil(async () => /checks passed|CYCLE START begins/i.test(await text(page, 'control-next-action')) || await page.getByTestId('control-cyclestart').isEnabled(),
    { timeout: 120_000, what: `${path.basename(file)} to load and pass its checks` }).catch(async (error) => {
    // the next-action line is not shown in every state; the console's last line then says why
    const why = await text(page, 'control-next-action').catch(() => '')
      || (await camConsole(page).innerText({ timeout: 2_000 }).catch(() => '(nothing shown)')).replace(/\s+/g, ' ').slice(0, 300)
    throw new Error(`loading ${path.basename(file)}: ${why} (${error.message})`)
  })
  const loaded = await text(page, 'control-progress-text')
  journey.log(`CONTROL loaded ${path.basename(file)}: ${loaded} | ${await text(page, 'control-next-action')}`)

  // Run, hold, jog, resume.
  await startSimulatorProgram(journey)
  // The simulator runs in real time; the operator's Feed override (10-200%) shortens the wait.
  const feedOverride = page.getByLabel('Feed override percent')
  if (await feedOverride.isVisible({ timeout: 10_000 }).catch(() => false)) {
    await feedOverride.fill('200')
    await feedOverride.press('Enter')
    await page.waitForTimeout(1_500)
    journey.log(`CONTROL feed override requested 200, box reads ${await feedOverride.inputValue()}`)
  } else {
    journey.log('CONTROL feed override box not shown; running at 100%')
  }
  await waitUntil(async () => {
    // "123/1970 moves · 6% time" (the older strip read "(6%)")
    const m = (await text(page, 'control-progress-text')).match(/(\d+)% time|\((\d+)%\)/)
    return m && Number(m[1] ?? m[2]) >= 5
  }, { timeout: 300_000, interval: 500, what: 'the program to get 5% in' })
  await journey.scene('control-mid-run')
  await journey.shot('step-09a-running')
  await page.getByTestId('control-feedhold').click()
  await waitUntil(async () => /Hold/i.test(await text(page, 'control-state-chip')), { timeout: 30_000, what: 'Feed Hold to hold' })
  journey.log(`CONTROL held: ${await text(page, 'control-progress-text')} | ${await text(page, 'control-next-action')}`)
  await journey.shot('step-09b-held')
  const zBefore = (await dro(page, 'machine'))[2]
  assert(await page.getByTestId('control-jog-z-plus').isEnabled(), 'Jog Z+ is not available while the program is held')
  await page.getByTestId('control-jog-z-plus').click()
  await waitUntil(async () => (await dro(page, 'machine'))[2] > zBefore + 0.1, { timeout: 15_000, what: 'Jog Z+ to move Z while held' })
  journey.log(`CONTROL jogged Z ${zBefore} -> ${(await dro(page, 'machine'))[2]}`)
  await page.getByTestId('control-cyclestart').click()
  await waitUntil(async () => /Running/i.test(await text(page, 'control-state-chip')), { timeout: 30_000, what: 'CYCLE START to resume' })
  // The posted program pauses itself (M0) at each tool change; the operator changes the
  // tool and presses CYCLE START. Each such pause is logged with where it stopped.
  const run = { programPauses: 0, toolChanges: 0, answeredMove: null }
  await waitUntil(() => runTick(page, journey, run),
    { timeout: 2_700_000, interval: 2_000, what: 'the program to run to the end' })
  if (run.failed) throw run.failed
  const { programPauses, toolChanges } = run
  ctx.data.programPauses = programPauses
  ctx.data.toolChanges = toolChanges
  const ended = await text(page, 'control-progress-text')
  journey.log(`CONTROL finished: ${ended} | ${await text(page, 'control-next-action')}`)

  // What the console said, in full, for the record; and the claims it must make.
  const toggle = page.getByTestId('control-console-toggle')
  if (/Expand/i.test((await toggle.getAttribute('aria-label')) ?? await toggle.innerText())) await toggle.click()
  const consoleText = await text(page, 'control-console')
  for (const line of consoleText.split('\n').map((l) => l.trim()).filter(Boolean)) journey.log(`CONTROL console ${line}`)
  assert(new RegExp(`connected to ${MACHINE.name}`).test(consoleText), 'the console never said it connected')
  assert(new RegExp(path.basename(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(consoleText), 'the console never named the loaded file')
  if (/still running - Feed Hold, then Stop\/Reset, before re-arming/.test(consoleText)) {
    journey.note('Control console printed "The program is still running - Feed Hold, then Stop/Reset, before re-arming" although the operator only pressed Feed Hold and CYCLE START (no re-arm).')
  }
  const pathCheck = consoleText.split('\n').filter((l) => /Path check:/.test(l))
  if (pathCheck.length) journey.note(`Control path check said: ${pathCheck.map((l) => l.trim()).join(' / ')}`)
  if (!/homed|Home/i.test(consoleText.replace(/Not homed[^\n]*/g, ''))) journey.note('The Control console records no line for Home All completing; its last homing line still says "Not homed".')
  ctx.data.control = { file: path.basename(file), loaded, ended }
}
