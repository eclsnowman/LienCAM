/** Owner 2026-11-10, 8:55 PM CT: install the tool, without tightening instructions. */
export function toolChangeHoldText(
  tool: number | null,
  hasSetter: boolean,
  resumesProgram: boolean,
  manualSpindle?: { rpm: number; direction: string },
): string {
  const measure = hasSetter ? 'measures it' : 'measures here (no setter)'
  const result = resumesProgram ? 'resumes' : 'applies its length'
  return `Install ${tool === null ? 'the next tool' : `T${tool}`}. Continue ${measure} and ${result}.`
    + (manualSpindle ? `\nStart spindle: ${manualSpindle.rpm} RPM ${manualSpindle.direction.toUpperCase()}.` : '')
}

export function clampHoldText(park: string): string {
  return `Fix the clamps; do not move the material or its zero.\nParked at "${park}".`
}
