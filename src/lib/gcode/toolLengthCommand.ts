/** Owner 2026-11-17: H0 cancels; omitted H names the spindle tool. */
export type ToolLengthCommand =
  | { mode: 'table'; tool: number; sign: 1 | -1 }
  | { mode: 'direct'; valueMm: number }
  | { mode: 'cancel' }

export function readToolLengthCommand(
  words: readonly { letter: string; value: number }[],
  currentTool: number | null,
  scale: number,
): ToolLengthCommand | { refusal: string } | null {
  const codes = words.filter((word) => word.letter === 'G').map((word) => word.value)
  const code = codes.find((g) => g === 43 || g === 43.1 || g === 44 || g === 49)
  if (code === undefined) return null
  if (code === 49) return { mode: 'cancel' }
  if (code === 43.1) {
    const z = words.find((word) => word.letter === 'Z')?.value
    return z === undefined || !Number.isFinite(z) ? { refusal: 'G43.1 needs a finite Z length' }
      : { mode: 'direct', valueMm: z * scale }
  }
  const h = words.find((word) => word.letter === 'H')?.value ?? currentTool
  if (h === null) return { refusal: `G${code} needs a current spindle tool or an H tool-table index` }
  if (!Number.isInteger(h) || h < 0) return { refusal: `G${code} needs a non-negative integer H tool-table index` }
  return h === 0 ? { mode: 'cancel' } : { mode: 'table', tool: h, sign: code === 44 ? -1 : 1 }
}
