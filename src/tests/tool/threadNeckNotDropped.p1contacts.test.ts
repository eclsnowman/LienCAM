import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildToolProfile, radiusAtZ, threadNeckLength } from '../../lib/tool/toolProfile'
import { checkAssemblyEnvelopeSweep, type SolidColumns } from '../../lib/cam/holderClearance'
import type { Tool } from '../../types'

// P1 re-measure 11-18 (PR #1313): a thread mill with a neck diameter but no
// shoulder length lost its neck, so the app modelled a full shank one pitch above
// the tooth. The plate bench's 19 "assembly contacts" were that shank.

const singlePoint = (over: Partial<Tool> = {}): Tool => ({
  id: 't', name: 'single point', type: 'thread_mill', diameter: 6, shankDiameter: 6,
  fluteLength: 60, overallLength: 100, numberOfFlutes: 2, material: 'carbide', coating: 'none',
  notes: '', feedsAndSpeeds: {}, threadPitch: 1.5, threadFormAngleDeg: 60, threadTeethCount: 1,
  neckDiameter: 3.5, ...over,
})

describe('thread mill neck without a shoulder length', () => {
  it('runs the neck up to the flute length instead of dropping it', () => {
    for (const shoulderLength of [undefined, 0]) {
      const profile = buildToolProfile(singlePoint({ shoulderLength }))
      // Just above the 1.5 mm tooth, and right up to the 60 mm flute length: the neck.
      expect(radiusAtZ(profile, 2)).toBeCloseTo(1.75, 9)
      expect(radiusAtZ(profile, 59.99)).toBeCloseTo(1.75, 9)
      // Above the flute length the cone up to the shank starts: never a longer neck than the tool states.
      expect(radiusAtZ(profile, 60.5)).toBeGreaterThan(1.75)
      expect(threadNeckLength({ shoulderLength, fluteLength: 60 }, 1.5)).toBe(58.5)
    }
    // Teeth as long as the flute: no neck length can be read, the shank starts at the teeth.
    expect(threadNeckLength({ shoulderLength: 0, fluteLength: 1.5 }, 1.5)).toBe(0)
  })

  it('keeps an entered shoulder length as the neck length', () => {
    const profile = buildToolProfile(singlePoint({ shoulderLength: 20 }))
    expect(radiusAtZ(profile, 1.5 + 19.9)).toBeCloseTo(1.75, 9)
    expect(radiusAtZ(profile, 1.5 + 20 + 3)).toBeCloseTo(3, 9)
  })

  it('clears a bored M24-ish hole on the thread orbit (the measured plate row)', () => {
    // Plate 0..9 bored to the minor diameter; tool orbit 8.942 mm (major 23.885 - crest 6).
    const cell = 0.1, half = 20, n = Math.round(2 * half / cell), holeR = (23.88453723748191 - 1.5) / 2
    const spanStart = new Uint32Array(n * n + 1), z: number[] = []
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      spanStart[j * n + i] = z.length
      if (Math.hypot(-half + (i + .5) * cell, -half + (j + .5) * cell) > holeR) z.push(0, 9)
    }
    spanStart[n * n] = z.length
    const plate: SolidColumns = { originX: -half, originY: -half, cell, nx: n, ny: n, spanStart, spanZ: Float64Array.from(z) }
    const orbit = 8.942
    // The production shank clearance (DEFAULT_CLEARANCE_ALLOWANCE_MM) is kept too.
    const sweep = (tool: Tool) => checkAssemblyEnvelopeSweep({
      from: { x: orbit, y: 0, z: 0 }, to: { x: 0, y: orbit, z: 0 }, tool, stock: plate, part: plate,
      workholding: [], cutsStock: true, allowanceMm: 0.25, partAllowanceMm: 0,
    }).collisions.filter(c => c.component !== 'cutter')
    expect(sweep(singlePoint())).toEqual([])
    expect(sweep(singlePoint({ shoulderLength: 20 }))).toEqual([])
    // A tool that really has no neck (shank right above the tooth) still hits the wall.
    expect(sweep(singlePoint({ neckDiameter: undefined })).length).toBeGreaterThan(0)
  })
})

describe('starter tool libraries', () => {
  it('every tool with a neck states its shoulder length', () => {
    for (const file of ['examples/tools/starter-tools-metric.json', 'examples/tools/starter-tools-inch.json']) {
      const raw = JSON.parse(readFileSync(file, 'utf8'))
      const tools: Partial<Tool>[] = Array.isArray(raw) ? raw : raw.tools
      expect(tools.length).toBeGreaterThan(0)
      for (const tool of tools) {
        if (tool.neckDiameter == null) continue
        expect(tool.shoulderLength, `${file}: ${tool.name}`).toBeGreaterThan(0)
      }
    }
  })
})
