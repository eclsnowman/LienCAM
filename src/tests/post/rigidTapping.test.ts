import { createHash } from 'node:crypto'
import { LINUXCNC_CONFIG } from '../../lib/post/dialects/linuxcnc'
import { GENERIC_CONFIG } from '../../lib/post/dialects/base'
import { GRBL_CONFIG } from '../../lib/post/dialects/grbl'
import { GRBLHAL_CONFIG } from '../../lib/post/dialects/grblhal'
import { emitCombinedProgram } from '../../lib/post/emit'
import { readGcodeProgram, type GcodeDialect } from '../../lib/gcode/reader'
import { buildPreviewModel } from '../../lib/machine/previewGeometry'
import { SimulatedController } from '../../lib/machine/simulatedController'
import type { QueuedMove } from '../../lib/machine/controller'
import type { LineEffect } from '../../lib/machine/simulatedProgramPreparation'
import { sampleFinalStock } from '../../lib/simulation/finalStockSampler'
import { compareDeviation } from '../../lib/simulation/deviationComparison'
import { frameRef } from '../../lib/geometry/coordinateFrames'
import { mkdirSync, writeFileSync } from 'node:fs'

import { expect, it, vi } from 'vitest'
import { makeMachine, makeOp, makeTool, makeWcs } from './helpers'
import { buildDrillToolpath } from '../../lib/cam/drill2d'
import { defaultDrillParams } from '../../kernel/parameterDefaults'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { resolveSpindle } from '../../lib/post/resolve'
import { emitProgram } from '../../lib/post/emit'
import { UCCNC_CONFIG } from '../../lib/post/dialects/uccnc'
import type { DrillParams } from '../../lib/cam/types'
import type { Tool } from '../../types'

function inputFor(tool: Tool, cycleType: DrillParams['cycleType']) {
  const machine = makeMachine({ minSpindleRpm: 0 })
  const op = makeOp({ type: 'drill', toolId: tool.id, params: { ...defaultDrillParams, cycleType, dwell: cycleType === 'dwell' ? 0.5 : 0 },
    heights: { clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -10, bottomHeightMode: 'absolute' } })
  const moves = buildDrillToolpath({ opId: op.id, setupId: 'setup', params: op.params as unknown as DrillParams,
    tool, heights: op.heights, passes: op.passes, linking: op.linking, wcsOrigin: { x: 0, y: 0, z: 0 },
    loops: [0, 20].map(x => ({ id: `hole-${x}`, closed: true, type: 'contour',
      points: [{x: x-2,y:-2},{x:x+2,y:-2},{x:x+2,y:2},{x:x-2,y:2}] })) })
  op.toolpathMoves = moves
  return { machine, setup: { wcs: makeWcs(), operations: [{ op, tool, moves,
    feeds: resolveFeedrates(tool, op.feedrateOverride), spindle: resolveSpindle(op, tool, machine), coolant: 'none' as const }] } }
}

// Requested review pin: all five non-tap cycle choices retain their complete UCCNC output.
it('keeps every non-tap UCCNC drill program unchanged', () => {
  const hashes = Object.fromEntries((['auto','simple','peck','chip_break','dwell'] as const).map(cycle => {
    const input = inputFor(makeTool({ type: 'drill' }), cycle)
    const result = emitProgram(input, UCCNC_CONFIG)
    expect(result.diagnostics).toEqual([])
    return [cycle, createHash('sha256').update(result.lines.join('\n')).digest('hex')]
  }))
  expect(hashes).toEqual({
    "auto": "3ab5f86a5b1cc6dc83a97f5f8ec52d456843ccd3d382ea3cedb1647b710206c5",
    "simple": "3ab5f86a5b1cc6dc83a97f5f8ec52d456843ccd3d382ea3cedb1647b710206c5",
    "peck": "96eed90f2ba294613eea6f22faa1fb29ae355db6b72ea72e1a0acb437b92f90e",
    "chip_break": "b90f4326bd5a0c63c7e0563cb1721ed7198544ee2172b9cd75d8158d5e3efb66",
    "dwell": "2a2fb2dc6b48caa708e92064035351cc78654de1abae8d47951b3b9421f14947"
})
})

// Owner 2026-11-13, WO-3526; review #2313: G84/G74 floating-chuck method, not G33.1.
it('posts and simulates the three ordered taps with pitch feed and handed reversal; refuses unsupported posts', async () => {
  const samples = [
    { name: 'M6x1', diameter: 6, threadPitch: 1, cutHand: 'right' as const, units: 'mm' as const, f: 600 },
    { name: 'quarter-20', diameter: 6.35, threadTpi: 20, cutHand: 'right' as const, units: 'inch' as const, f: 30 },
    { name: 'LH-M8x1.25', diameter: 8, threadPitch: 1.25, cutHand: 'left' as const, units: 'mm' as const, f: 750 },
  ]
  const evidence: unknown[] = []
  for (const sample of samples) {
    const tool = makeTool({ ...sample, type: 'tap', feedsAndSpeeds: { default: {
      rpm: 600, feedRate: 123, plungeRate: 77, depthOfCut: 2, stepover: 1,
    } } })
    const input = inputFor(tool, 'tap')
    const expectedMmFeed = sample.f * (sample.units === 'inch' ? 25.4 : 1)
    const camPlunges = input.setup.operations[0].moves.filter(m => m.role === 'plunge')
    expect(camPlunges.map(m => m.feed)).toEqual([expectedMmFeed, expectedMmFeed])
    expect(input.setup.operations[0].moves.filter(m => m.role === 'retract').map(m => m.feed)).toEqual([expectedMmFeed, expectedMmFeed])
    for (const base of [LINUXCNC_CONFIG]) {
      const config = { ...base, format: { ...base.format, units: sample.units } }
      const result = emitProgram(input, config)
      expect(result.diagnostics).toEqual([])
      const text = result.lines.join('\n')
      const g = sample.cutHand === 'left' ? 'G74' : 'G84'
      const spindle = sample.cutHand === 'left' ? 'M4' : 'M3'
      expect(text).toMatch(new RegExp(`^${spindle} S600$`, 'm'))
      expect(text).toContain(`${g} X`)
      expect(text).not.toContain(g === 'G74' ? 'G84 X' : 'G74 X')
      const cycle = result.lines.find(l => l.includes(`${g} X`))!
      expect(cycle).toMatch(/\bP0(?:\s|$)/)
      expect(Number(/\bF([\d.]+)/.exec(cycle)![1])).toBe(sample.f)
      if (sample.units === 'inch') expect(cycle).toMatch(/\bF30(?:\s|$)/)
      expect(result.lines.filter(l => l === 'G80')).toHaveLength(1)
      const read = readGcodeProgram(text, { dialect: base.id as GcodeDialect,
        sessionWcs: 'G54', initialPosition: { x: 0, y: 0, z: 0 } })
      expect(read.ok, read.ok ? '' : read.refusal.message).toBe(true)
      if (read.ok) {
        expect(read.program.moves.filter(m => m.role === 'retract').map(m => m.feed))
          .toEqual([expectedMmFeed, expectedMmFeed])
      }
      const preview = buildPreviewModel(text)
      expect(preview.refusal, text).toBeNull()
      const upwardFeeds = preview.moves.filter(m => m.kind === 'feed' && m.to.z > m.from.z)
      expect(upwardFeeds).toHaveLength(2)
      for (const move of upwardFeeds) expect(move.to.z).toBeCloseTo(5, 2)
      expect(upwardFeeds.map(m => m.feedMmMin)).toEqual([expectedMmFeed, expectedMmFeed])
      const observed: string[] = []
      const sim = new SimulatedController({ onAccessories: state => observed.push(state.spindle) }, { dialect: config })
      const loaded = sim.loadJob(text)
      expect(loaded.ok, loaded.ok ? '' : loaded.reason).toBe(true)
      const embedded = (sim as unknown as { embeddedEffects: Map<QueuedMove, LineEffect> }).embeddedEffects
      expect([...embedded.values()].map(e => e.spindle?.dir))
        .toEqual(sample.cutHand === 'left' ? ['cw', 'ccw', 'cw', 'ccw'] : ['ccw', 'cw', 'ccw', 'cw'])
      // Independent intended cylindrical envelope: radius from the tap, floor -10.
      // This proves stock gouge detection, not thread form or spindle synchronization.
      const moves = preview.moves.map(m => ({ type: m.kind === 'rapid' ? 'rapid' as const : 'feed' as const,
        x: m.to.x, y: m.to.y, z: m.to.z, role: m.kind === 'rapid' ? 'rapid' as const : 'plunge' as const }))
      const frame = frameRef({ kind: 'world', projectEpoch: 'p7-6', entityId: sample.name, revision: '1' })
      const stock = await sampleFinalStock([{ moves, cutter: { kind: 'flat', diameter: tool.diameter }, liftMm: 0 }], {
        frame, bounds: { minX: -6, maxX: 26, minY: -6, maxY: 6, minZ: -12, maxZ: 0 }, cellMm: 0.25,
      })
      const deviation = await compareDeviation(stock, { frame, topAt: (x,y) =>
        [0,20].some(cx => Math.hypot(x-cx,y) <= tool.diameter / 2) ? -10 : 0 },
        { toleranceMm: 0.01, maxCellMm: 0.25 })
      expect(deviation.counts.gouge).toBe(0)
      expect(deviation.counts.match).toBeGreaterThan(0)
      vi.useFakeTimers()
      try {
        await sim.connect({ kind: 'none' })
        await vi.advanceTimersByTimeAsync(2000)
        expect(sim.startJob()).toBe(true)
        for (let t = 0; t < 2000 && sim.jobProgress().phase !== 'complete'; t++) {
          if (sim.status().state === 'hold') sim.resumeJob()
          await vi.advanceTimersByTimeAsync(100)
        }
        expect(sim.jobProgress().phase).toBe('complete')
        expect(observed).toContain('cw')
        expect(observed).toContain('ccw')
      } finally {
        await sim.disconnect?.()
        vi.useRealTimers()
      }
      evidence.push({ sample: sample.name, dialect: base.id, feed: sample.f, upwardFeeds: upwardFeeds.length, gouges: deviation.counts.gouge })
      if (process.env.P7_6_EVIDENCE) {
        mkdirSync('.test-scratch/p7-6/samples', { recursive: true })
        writeFileSync(`.test-scratch/p7-6/samples/${base.id}-${sample.name}.nc`, text + '\n')
      }
    }
    for (const config of [GRBL_CONFIG, GRBLHAL_CONFIG, GENERIC_CONFIG, UCCNC_CONFIG]) {
      const refused = emitProgram(input, config)
      expect(refused.lines).toEqual([])
      expect(refused.diagnostics[0].message).toContain('does not support this G84/G74 Tap cycle')
      expect(emitCombinedProgram([input], config, { pauseBetweenSetups: false }).lines).toEqual([])
    }
  }
  console.log('TAP_EVIDENCE', JSON.stringify(evidence))
})
