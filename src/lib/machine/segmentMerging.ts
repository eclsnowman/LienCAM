/** P3-15: board telemetry, never a replacement for saved/profile settings. */
export interface SegmentMergingReadback {
  ok: boolean
  error: string | null
  maxLinearUnificationLength: number | null
  maxLinearAddLength: number | null
  sampledAt: string | null
}

export const SEGMENT_MERGING_FIELDS = [
  ['MaxLinearunificationlenght', 'maxLinearUnificationLength'],
  ['MaxLinearaddlenght', 'maxLinearAddLength'],
] as const

export function readSegmentMerging(value: unknown): SegmentMergingReadback | undefined {
  if (value === undefined) return undefined // older bridge, no readback support
  const v = value as Partial<SegmentMergingReadback> | null
  const valid = v?.ok === true
    && typeof v.maxLinearUnificationLength === 'number' && Number.isFinite(v.maxLinearUnificationLength)
    && typeof v.maxLinearAddLength === 'number' && Number.isFinite(v.maxLinearAddLength)
    && typeof v.sampledAt === 'string' && Number.isFinite(Date.parse(v.sampledAt))
  return valid ? {
    ok: true, error: null,
    maxLinearUnificationLength: v.maxLinearUnificationLength!,
    maxLinearAddLength: v.maxLinearAddLength!,
    sampledAt: v.sampledAt!,
  } : {
    ok: false, error: typeof v?.error === 'string' ? v.error : 'Segment merging was not read.',
    maxLinearUnificationLength: null, maxLinearAddLength: null, sampledAt: null,
  }
}
