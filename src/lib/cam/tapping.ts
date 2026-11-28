import type { Tool } from '../../types'

/** Stored lengths are mm; TPI is an alternate tap-tool entry, never an operation feed. */
export function tapPitchMm(tool: Tool): number {
  if (tool.type !== 'tap') throw new Error('Tap cycle needs a tap tool.')
  const pitch = tool.threadTpi !== undefined ? 25.4 / tool.threadTpi : tool.threadPitch
  if (pitch === undefined || !Number.isFinite(pitch) || pitch <= 0) {
    throw new Error('Set the tap tool pitch or threads per inch to a positive number.')
  }
  return pitch
}

export function tapFeedMmMin(tool: Tool, rpm: number): number {
  const pitch = tapPitchMm(tool)
  if (!Number.isFinite(rpm) || rpm <= 0) throw new Error('Tap cycle needs a positive spindle speed.')
  return rpm * pitch
}
