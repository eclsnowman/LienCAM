// Spec E-NOTICE (Owner 11-14: "I just said don't switch an entry type on a user
// without telling them."): every entry that differs from the operator's chosen
// one is said, folded into ONE console line per operation.
import { describe, expect, it } from 'vitest'
import { aggregateEntryNotices, entrySwitchNotice, reportEntry } from '../../kernel/notices/entryReport'
import { linkWaterlinePasses } from '../../cam3d/strategies/waterline/link'
import type { WaterlinePass } from '../../cam3d/strategies/waterline/loops'
import type { LoopData, PocketWorkerPayload } from '../../lib/cam/types'
import type { Tool } from '../../types'

const { buildPocketToolpath } = await import('../../lib/cam/pocket2d')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')
await ensureClipperReady()

const tool = {
  id: 't', name: '6 mm flat endmill', type: 'flat_end_mill', diameter: 6, fluteLength: 20,
  shankDiameter: 6, overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 12000, feedRate: 900, plungeRate: 250, depthOfCut: 5, stepover: 2.4 } },
} as unknown as Tool
const rect = (x1: number, y1: number): LoopData => ({
  id: 'outer', closed: true, type: 'contour',
  points: [{ x: 0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: y1 }, { x: 0, y: y1 }],
})

/** A Pocket with Helix chosen; its console notices, folded as the store folds them. */
function pocketNotices(outer: LoopData): string[] {
  const said: string[] = []
  const moves = buildPocketToolpath({
    opId: 'o', setupId: 's',
    params: {
      geometryId: 'g', loopIds: [outer.id], direction: 'climb', orderStrategy: 'by_region',
      fillStrategy: 'inside_out', floorStockToLeave: 0, finishContour: false,
      helixDiameter: 80, overlapMm: 0, stepoverLeadIn: 'none', stayDown: false, stayDownLift: 1,
    },
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -4, bottomHeightMode: 'absolute',
    },
    passes: { stepdown: 2, stepover: 2.4, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 8, leadInRadius: 0, leadOutRadius: 0 },
    tool,
    stockBlock: { min: { x: -10, y: -10, z: -20 }, max: { x: 70, y: 50, z: 0 } },
    loops: [outer],
    wcsOrigin: { x: 0, y: 0, z: 0 },
  } as unknown as PocketWorkerPayload, undefined, m => said.push(m))
  expect(moves.some(m => m.role === 'cut')).toBe(true)
  return aggregateEntryNotices(said)
}

describe('E-NOTICE: a switched entry is said once per operation', () => {
  it('Pocket: Helix chosen in a slot too narrow for it says Ramp, once', () => {
    const lines = pocketNotices(rect(60, 6.3)).filter(l => l.includes('chosen;'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^Helix chosen; used Ramp at (X-?\d+\.\d Y-?\d+\.\d|\d+ places \(first X-?\d+\.\d Y-?\d+\.\d\)) - no room for a 4\.8 mm helix\.$/)
  })

  it('Pocket: a helix reduced to fit is said too', () => {
    expect(pocketNotices(rect(60, 7.5)).filter(l => l.includes('chosen;'))).toEqual([
      expect.stringMatching(/^Helix chosen; used a smaller helix at X\d+\.\d Y\d+\.\d - no room for a 4\.8 mm helix; used 0\.9 mm\.$/),
    ])
  })

  it('the chosen entry used everywhere gives no line', () => {
    expect(pocketNotices(rect(60, 40)).filter(l => l.includes('chosen;'))).toEqual([])
    // A matching entry, Auto, and an explicit Plunge never record.
    const said: string[] = []
    reportEntry(m => said.push(m), { chosen: 'Helix', used: 'helix', at: { x: 0, y: 0 }, reason: 'r' })
    reportEntry(m => said.push(m), { chosen: 'Auto', used: 'ramp', at: { x: 0, y: 0 }, reason: 'r' })
    reportEntry(m => said.push(m), { chosen: 'Plunge', used: 'ramp', at: { x: 0, y: 0 }, reason: 'r' })
    expect(said).toEqual([])
  })

  it('3D waterline: a loop too small to ramp is skipped and said', () => {
    const tiny: WaterlinePass = { xy: new Float64Array([5, 5, 5.05, 5, 5.05, 5.05, 5, 5.05]), z: 8, level: 0,
      closed: true, materialInside: true, region: 0 }
    const said: string[] = []
    linkWaterlinePasses([tiny], { clearanceZ: 15, retractZ: 13, feedZ: 11, materialTopZ: 10 },
      { stepdown: 2, cutterRadiusMm: 2, onEntryNotice: m => said.push(m) })
    expect(aggregateEntryNotices(said)).toEqual([
      'Ramp chosen; skipped at X5.0 Y5.0 - the waterline loop is too short to ramp; no room for a helix or ramp; ' +
      'choose Plunge entry if your end mill is center-cutting, or use a smaller tool.',
    ])
  })

  it('skips and switches of one operation fold into one line with counts and the first place', () => {
    const notices = [
      'Workholding note.',
      entrySwitchNotice({ chosen: 'Helix', used: 'ramp', at: { x: 12, y: 40.5 }, reason: 'no room for a 6.0 mm helix' }),
      entrySwitchNotice({ chosen: 'Helix', used: 'ramp', at: { x: 20, y: 1 }, reason: 'no room for a 6.0 mm helix' }),
      entrySwitchNotice({ chosen: 'Helix', used: 'skip', at: 'region 2', reason: 'no room for a 6.0 mm helix' }),
      entrySwitchNotice({ chosen: 'Helix', used: 'ramp', at: { x: 30, y: 2 }, reason: 'no room for a 6.0 mm helix' }),
    ]
    expect(aggregateEntryNotices(notices)).toEqual([
      'Workholding note.',
      'Helix chosen; used Ramp at 3 places (first X12.0 Y40.5); skipped at region 2 - no room for a 6.0 mm helix; ' +
      'no room for a helix or ramp; choose Plunge entry if your end mill is center-cutting, or use a smaller tool.',
    ])
  })
})
