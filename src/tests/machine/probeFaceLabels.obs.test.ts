// P4-MACHINE-OBS follow-up (Architect 11-18): a Boss or Bore touch is named in the
// operator's words - the face or wall the Probing screen's own pictures name -
// never the internal key ("Probe xNegative"). Moving X- meets a boss's RIGHT
// face and a bore's LEFT wall (probeScene faceName).
import { describe, expect, it } from 'vitest'
import { planFeatureProbeCycle } from '../../lib/machine/probeFeatureCycle'
import { DEFAULT_ZPROBE_CONFIG, resolveProbeConfig } from '../../lib/machine/toolTable'
import { deriveMachineEnvelopeFromConvention } from '../../lib/machine/machineEnvelope'

const ENVELOPE = deriveMachineEnvelopeFromConvention(
  {
    x: { homesToward: 'min', machineZeroAt: 'min' },
    y: { homesToward: 'min', machineZeroAt: 'min' },
    z: { homesToward: 'min', machineZeroAt: 'min' },
  },
  { x: 738, y: 724.5, z: 128.9 },
)

function labels(kind: 'boss' | 'bore', approachFromTop?: boolean): string[] {
  const planned = planFeatureProbeCycle({
    kind, start: { x: 300, y: 275, z: 45 }, envelope: ENVELOPE, config: resolveProbeConfig(null, DEFAULT_ZPROBE_CONFIG),
    tipRadiusMm: 1.5, nominalSizeXmm: 50, nominalSizeYmm: 50, topSearchMm: 25, depthBelowTopMm: 5,
    ...(approachFromTop === undefined ? {} : { approachFromTop }),
  })
  if (!planned.ok) throw new Error(planned.reason)
  return planned.plan.steps.map((s) => s.label)
}

describe('Boss and Bore touches are named by the face the probe meets', () => {
  it('Boss from the top: right, left, back, front face', () => {
    expect(labels('boss').filter((l) => l.startsWith('Probe '))).toEqual(
      ['Probe right face', 'Probe left face', 'Probe back face', 'Probe front face'])
  })

  it('Boss from beside: the same four faces, and the moves between them say which', () => {
    const all = labels('boss', false)
    expect(all.filter((l) => l.startsWith('Probe '))).toEqual(
      ['Probe right face', 'Probe left face', 'Probe back face', 'Probe front face'])
    expect(all).toContain('Lift clear after the right face')
    expect(all).toContain('Cross above boss to the left face')
    expect(all).toContain('Lower outside the left face')
  })

  it('Bore: left, right, front, back wall', () => {
    const all = labels('bore')
    expect(all.filter((l) => l.startsWith('Probe '))).toEqual(
      ['Probe left wall', 'Probe right wall', 'Probe front wall', 'Probe back wall'])
    expect(all).toContain('Return toward start after the left wall')
  })

  it('no internal key reaches a label', () => {
    for (const all of [labels('boss'), labels('boss', false), labels('bore')]) {
      expect(all.join('\n')).not.toMatch(/(x|y)(Negative|Positive)/)
    }
  })
})
