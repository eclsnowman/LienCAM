import { describe, it, expect } from 'vitest'
import {
  THREAD_PRESETS,
  THREAD_STANDARDS,
  findThreadPreset,
  findThreadByMajor,
  findThreadByBore,
} from '../../lib/cam/threadPresets'

describe('thread-size presets table', () => {
  it('is non-empty', () => {
    expect(THREAD_PRESETS.length).toBeGreaterThan(0)
  })

  it('M10x1.5 has majorDiameter 10 and pitch 1.5', () => {
    const m10 = findThreadPreset('M10x1.5')
    expect(m10).toBeDefined()
    expect(m10!.majorDiameter).toBe(10)
    expect(m10!.pitch).toBe(1.5)
  })

  it('a UNC entry derives pitch == 25.4 / tpi', () => {
    const unc = findThreadPreset('3/8-16-UNC')
    expect(unc).toBeDefined()
    expect(unc!.tpi).toBe(16)
    expect(unc!.pitch).toBeCloseTo(25.4 / 16, 12)
    expect(Math.abs(unc!.pitch - 25.4 / 16)).toBeLessThan(1e-9)
  })

  it('findThreadPreset returns undefined for unknown / empty id', () => {
    expect(findThreadPreset('')).toBeUndefined()
    expect(findThreadPreset('nope')).toBeUndefined()
  })

  // ── curated dropdown list must remain unchanged ──
  it('THREAD_PRESETS curated dropdown is unchanged (length + ids/order)', () => {
    expect(THREAD_PRESETS.length).toBe(16)
    expect(THREAD_PRESETS.map(p => p.id)).toEqual([
      'M3x0.5', 'M4x0.7', 'M5x0.8', 'M6x1.0', 'M8x1.25', 'M10x1.5',
      'M12x1.75', 'M16x2.0', 'M20x2.5', 'M24x3.0',
      '1/4-20-UNC', '5/16-18-UNC', '3/8-16-UNC', '1/2-13-UNC',
      '1/4-28-UNF', '3/8-24-UNF',
    ])
    // dropdown still resolves via findThreadPreset
    expect(findThreadPreset('M10x1.5')).toBeDefined()
  })
})

describe('THREAD_STANDARDS snap table', () => {
  it('tap-drill follows the major - pitch rule exactly for key sizes', () => {
    const m10 = THREAD_STANDARDS.find(t => t.id === 'M10x1.5')!
    const m6 = THREAD_STANDARDS.find(t => t.id === 'M6x1.0')!
    const m16 = THREAD_STANDARDS.find(t => t.id === 'M16x2.0')!
    expect(m10.tapDrill).toBe(8.5)
    expect(m6.tapDrill).toBe(5.0)
    expect(m16.tapDrill).toBe(14.0)
  })
})

describe('findThreadByMajor (boss OD -> thread)', () => {
  it('16.0 -> M16x2.0 coarse (major 16, pitch 2, coarsest on tie)', () => {
    const t = findThreadByMajor(16.0)
    expect(t).toBeDefined()
    expect(t!.majorDiameter).toBe(16)
    expect(t!.pitch).toBe(2)
    expect(t!.id).toBe('M16x2.0')
  })

  it('6.0 -> M6 coarse', () => {
    const t = findThreadByMajor(6.0)
    expect(t).toBeDefined()
    expect(t!.id).toBe('M6x1.0')
    expect(t!.majorDiameter).toBe(6)
  })

  it('99 -> undefined (nothing within tolerance)', () => {
    expect(findThreadByMajor(99)).toBeUndefined()
  })

  it('respects the tolerance window', () => {
    // 10.3 is 0.3 from M10 -> inside default 0.4 tol
    expect(findThreadByMajor(10.3)!.majorDiameter).toBe(10)
    // ...but outside a tight 0.1 tol
    expect(findThreadByMajor(10.3, 0.1)).toBeUndefined()
  })
})

describe('findThreadByBore (tap-drill hole -> thread)', () => {
  it('8.5 -> M10x1.5 (major 10, pitch 1.5)', () => {
    const t = findThreadByBore(8.5)
    expect(t).toBeDefined()
    expect(t!.majorDiameter).toBe(10)
    expect(t!.pitch).toBe(1.5)
    expect(t!.id).toBe('M10x1.5')
  })

  it('5.0 -> M6x1.0', () => {
    const t = findThreadByBore(5.0)
    expect(t).toBeDefined()
    expect(t!.id).toBe('M6x1.0')
    expect(t!.majorDiameter).toBe(6)
  })

  it('99 -> undefined (nothing within tolerance)', () => {
    expect(findThreadByBore(99)).toBeUndefined()
  })
})

// WO-3344: the tapped-hole catalogue, checked against the standards' own
// numbers written out here (not recomputed from the module's helpers).
import {
  TAPPED_HOLE_THREADS,
  G_PIPE_THREADS,
  RP_PIPE_THREADS,
  PIPE_THREAD_STANDARDS,
  findTappedThread,
  holeThreadProblem,
} from '../../lib/cam/threadPresets'

describe('WO-3344 tapped-hole catalogue', () => {
  // [id, pitch mm, pilot mm] -- metric: ISO 261 pitch, pilot = major - pitch.
  const METRIC: Array<[string, number, number]> = [
    ['M1.6x0.35', 0.35, 1.25], ['M2x0.4', 0.4, 1.6], ['M2.5x0.45', 0.45, 2.05], ['M3x0.5', 0.5, 2.5],
    ['M4x0.7', 0.7, 3.3], ['M5x0.8', 0.8, 4.2], ['M6x1.0', 1, 5], ['M8x1.25', 1.25, 6.75],
    ['M10x1.5', 1.5, 8.5], ['M12x1.75', 1.75, 10.25], ['M14x2.0', 2, 12], ['M16x2.0', 2, 14],
    ['M20x2.5', 2.5, 17.5], ['M24x3.0', 3, 21], ['M30x3.5', 3.5, 26.5], ['M36x4.0', 4, 32],
    ['M8x1.0', 1, 7], ['M10x1.0', 1, 9], ['M10x1.25', 1.25, 8.75], ['M12x1.25', 1.25, 10.75],
    ['M12x1.5', 1.5, 10.5], ['M14x1.5', 1.5, 12.5], ['M16x1.5', 1.5, 14.5], ['M18x1.5', 1.5, 16.5],
    ['M20x1.5', 1.5, 18.5], ['M22x1.5', 1.5, 20.5], ['M24x2.0', 2, 22], ['M27x2.0', 2, 25],
    ['M30x2.0', 2, 28], ['M33x2.0', 2, 31], ['M36x3.0', 3, 33],
  ]
  // [id, TPI, major inch, 75% cut-tap pilot inch (published drill chart)].
  const UNIFIED: Array<[string, number, number, number]> = [
    ['#4-40-UNC', 40, 0.112, 0.089], ['#6-32-UNC', 32, 0.138, 0.1065], ['#8-32-UNC', 32, 0.164, 0.136],
    ['#10-24-UNC', 24, 0.19, 0.1495], ['#12-24-UNC', 24, 0.216, 0.177], ['1/4-20-UNC', 20, 0.25, 0.201],
    ['5/16-18-UNC', 18, 0.3125, 0.257], ['3/8-16-UNC', 16, 0.375, 0.3125], ['7/16-14-UNC', 14, 0.4375, 0.368],
    ['1/2-13-UNC', 13, 0.5, 0.421875], ['5/8-11-UNC', 11, 0.625, 0.53125], ['3/4-10-UNC', 10, 0.75, 0.65625],
    ['7/8-9-UNC', 9, 0.875, 0.765625], ['1-8-UNC', 8, 1, 0.875],
    ['#4-48-UNF', 48, 0.112, 0.0935], ['#6-40-UNF', 40, 0.138, 0.113], ['#8-36-UNF', 36, 0.164, 0.136],
    ['#10-32-UNF', 32, 0.19, 0.159], ['#12-28-UNF', 28, 0.216, 0.182], ['1/4-28-UNF', 28, 0.25, 0.213],
    ['5/16-24-UNF', 24, 0.3125, 0.272], ['3/8-24-UNF', 24, 0.375, 0.332], ['7/16-20-UNF', 20, 0.4375, 0.390625],
    ['1/2-20-UNF', 20, 0.5, 0.453125], ['5/8-18-UNF', 18, 0.625, 0.578125], ['3/4-16-UNF', 16, 0.75, 0.6875],
    ['7/8-14-UNF', 14, 0.875, 0.8125], ['1-12-UNF', 12, 1, 0.921875],
  ]
  // [nominal, TPI, major mm] -- ISO 228-1 / ISO 7-1; G and Rp share these.
  const PIPE: Array<[string, number, number]> = [
    ['1/8', 28, 9.728], ['1/4', 19, 13.157], ['3/8', 19, 16.662], ['1/2', 14, 20.955], ['3/4', 14, 26.441], ['1', 11, 33.249],
  ]

  it('retains the checked metric, unified and pipe rows with the P7-5 ISO expansion', () => {
    const expected = [...METRIC.map(r => r[0]), ...UNIFIED.map(r => r[0]), ...PIPE.map(r => `G${r[0]}`), ...PIPE.map(r => `Rp${r[0]}`)]
    // Plan P7-5 deliberately completes ISO 261; the former exact subset is stale.
    expect(TAPPED_HOLE_THREADS.map(t => t.id)).toEqual(expect.arrayContaining(expected))
    expect(TAPPED_HOLE_THREADS).toHaveLength(392)
    expect(new Set(TAPPED_HOLE_THREADS.map(t => t.id)).size).toBe(TAPPED_HOLE_THREADS.length)
  })

  it.each(METRIC)('%s: pitch %s, pilot %s (major - pitch)', (id, pitch, pilot) => {
    const t = findTappedThread(id)!
    expect(t.pitch).toBe(pitch)
    expect(t.pilotDiameter).toBeCloseTo(pilot, 9)
  })

  it.each(UNIFIED)('%s: pitch = 25.4 / %s exactly, pilot from the 75%% column', (id, tpi, majorInch, pilotInch) => {
    const t = findTappedThread(id)!
    expect(t.tpi).toBe(tpi)
    expect(t.pitch).toBe(25.4 / tpi)
    expect(t.majorDiameter).toBeCloseTo(majorInch * 25.4, 9)
    expect(t.pilotDiameter).toBeCloseTo(pilotInch * 25.4, 9)
    expect(t.pilotDiameter).toBeLessThan(t.majorDiameter)
  })

  it.each(PIPE)('G and Rp %s: %s TPI, true major %s mm (the label is nominal)', (size, tpi, major) => {
    for (const t of [findTappedThread(`G${size}`)!, findTappedThread(`Rp${size}`)!]) {
      expect(t.tpi).toBe(tpi)
      expect(t.pitch).toBe(25.4 / tpi)
      expect(t.majorDiameter).toBe(major)
      expect(t.pilotDiameter).toBeLessThan(major - t.pitch)
    }
  })

  it('G 1/4 is a 13.157 mm major thread, not 6.35', () => {
    expect(findTappedThread('G1/4')!.majorDiameter).toBe(13.157)
    expect(findTappedThread('G1/4')!.label).toBe('G 1/4')
    expect(G_PIPE_THREADS).toHaveLength(6)
    expect(RP_PIPE_THREADS).toHaveLength(6)
    expect(PIPE_THREAD_STANDARDS).toHaveLength(12)
  })

  it('pipe rows never join the bore/boss snap table', () => {
    expect(THREAD_STANDARDS.some(t => t.id.startsWith('G') || t.id.startsWith('Rp'))).toBe(false)
    expect(findThreadByBore(11.8)?.id).not.toBe('G1/4')
  })

  it('holeThreadProblem names a bad thread and passes a good one', () => {
    expect(holeThreadProblem({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 118 }, 10)).toBeUndefined()
    expect(holeThreadProblem({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 118 }, undefined)).toBeUndefined()
    expect(holeThreadProblem(undefined, 10)).toBe('missing')
    expect(holeThreadProblem({ designation: 'M5x0.8', tapDepth: 12, drillPointDeg: 118 }, 10)).toBe('tapDeeperThanHole')
    expect(holeThreadProblem({ designation: 'nope', tapDepth: 8, drillPointDeg: 118 }, 10)).toBe('designation')
    expect(holeThreadProblem({ designation: 'M5x0.8', tapDepth: 0, drillPointDeg: 118 }, 10)).toBe('tapDepth')
    expect(holeThreadProblem({ designation: 'M5x0.8', tapDepth: 8, drillPointDeg: 180 }, 10)).toBe('drillPoint')
  })
})
