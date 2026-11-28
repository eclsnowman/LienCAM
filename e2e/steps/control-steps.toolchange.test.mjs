// Step 9's run loop against a simulated multi-change program (no app, no browser):
// three manual tool changes that each need a new Z zero (T2, T3, then back to T1 in the
// first-tool wording) and one plain M0 pause. The typed Z move ends each hold as a kept
// stop that reads Idle, as the real Control page does, so the loop must resume on Idle too.
import test from 'node:test'
import assert from 'node:assert/strict'
import { runTick } from './control-steps.mjs'

function simulatedControl({ total = 400, changes, pauses = [] }) {
  const s = { chip: 'Running', move: 0, console: '', cycle: false, mdi: false, z: -40, zTarget: null,
    needsZero: false, resumes: [], zeroAt: [], plainResumes: [] }
  const advance = () => {
    if (s.chip !== 'Running') return
    s.move += 10
    const change = changes.find((c) => c.at === s.move)
    if (change) {
      s.chip = 'Hold'; s.cycle = false; s.mdi = true; s.needsZero = true; s.change = change
      s.console += `\n${change.first ? `T${change.tool} on line ${change.at}: fit T${change.tool}, set its Z zero, then press CYCLE START.` : `Held for a tool change - fit T${change.tool}, set its G54 Z zero, then press CYCLE START.`}`
    } else if (pauses.includes(s.move)) {
      s.chip = 'Hold'; s.cycle = true; s.console += '\nProgram paused (M0). Press CYCLE START.'
    }
  }
  const nodes = {
    'control-next-action': { innerText: async () => (s.move >= total ? 'Cycle complete' : 'Running') },
    'control-progress-text': { innerText: async () => { advance(); return `${Math.min(s.move, total)}/${total} moves` } },
    'control-console': { innerText: async () => s.console },
    'control-state-chip': { innerText: async () => s.chip },
    'control-cyclestart': {
      isEnabled: async () => s.cycle,
      click: async () => {
        if (!s.cycle) throw new Error('CYCLE START clicked while dark')
        if (s.needsZero) throw new Error('resumed before Z zero')
        s.cycle = false
        if (s.change) { s.resumes.push({ tool: s.change.tool, chip: s.chip }); s.change = null } else s.plainResumes.push(s.move)
        s.chip = 'Running'
      },
    },
    'control-mdi-input': {
      isEnabled: async () => s.mdi,
      fill: async (v) => { s.typed = v },
      press: async () => { s.zTarget = Number(/Z(-?[\d.]+)/.exec(s.typed)[1]); s.chip = 'Idle' }, // kept stop
    },
    'control-dro-machine-z': { inputValue: async () => { if (s.zTarget !== null) s.z = s.zTarget; return String(s.z) } },
    'control-dro-machine-x': { inputValue: async () => '0' },
    'control-dro-machine-y': { inputValue: async () => '0' },
    'control-zero-z': {
      click: async () => {
        if (!s.needsZero) throw new Error('Z ZERO with nothing asked')
        s.zeroAt.push(s.z); s.needsZero = false; s.cycle = true
      },
    },
  }
  const page = { getByTestId: (id) => nodes[id] ?? (() => { throw new Error(`no ${id}`) })(), waitForTimeout: async () => {} }
  return { page, s }
}

test('step 9 answers every tool change and resumes from the kept stop (Idle) exactly once each', async () => {
  const { page, s } = simulatedControl({
    changes: [{ at: 100, tool: 2 }, { at: 200, tool: 3 }, { at: 300, tool: 1, first: true }],
    pauses: [250],
  })
  const logs = []
  const journey = { log: (m) => logs.push(m), shot: async () => {} }
  const run = { programPauses: 0, toolChanges: 0, answeredMove: null }
  let done = false
  for (let i = 0; i < 500 && !done; i++) done = await runTick(page, journey, run)
  assert.equal(run.failed, undefined, run.failed?.message)
  assert.ok(done, `the program did not reach the end; stuck at ${s.move} (${s.chip}). ${logs.at(-1) ?? ''}`)
  assert.equal(run.toolChanges, 3)
  assert.deepEqual(s.resumes, [{ tool: 2, chip: 'Idle' }, { tool: 3, chip: 'Idle' }, { tool: 1, chip: 'Idle' }])
  assert.deepEqual(s.zeroAt, [-60, -60, -60])
  assert.equal(run.programPauses, 1)
  assert.deepEqual(s.plainResumes, [250])
})

test('a tool change whose typed moves are closed fails loudly and at once', async () => {
  const { page, s } = simulatedControl({ changes: [{ at: 100, tool: 2 }] })
  const run = { programPauses: 0, toolChanges: 0, answeredMove: null }
  let done = false
  for (let i = 0; i < 50 && !done; i++) {
    if (s.chip === 'Hold') s.mdi = false
    done = await runTick(page, { log() {}, shot: async () => {} }, run)
  }
  assert.ok(done)
  assert.match(run.failed?.message ?? '', /T2's tool change: typed moves are closed/)
})
