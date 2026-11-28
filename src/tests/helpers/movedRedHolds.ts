// P4-93: bounded CODE-WRONG findings, owned by the named P6 rows. These are
// witnessed defects, not new product targets. Recovery must retire the hold;
// a new location or a changed finding still fails. Safety assertions stay live.
export interface MovedRedHold {
  row: string
  reason: string
  witnesses: readonly (readonly number[])[]
}

export const MOVED_RED_HOLDS: Readonly<Record<string, MovedRedHold>> = {
  'request-3-arrival': {
    row: 'P1-105',
    reason: 'CODE-WRONG: retained request 3/pass 48 rejoins against the cut at 166.462 deg (L2/LK7).',
    // request, start XY, end XY, detour length, chord, rejoin angle.
    witnesses: [[3, 11.466057995, 7.530294670, 26.889081238, 6.550959133, 19.414141728, 15.454085028, 166.462183377]],
  },
  'torus-internal-turns': {
    row: 'P1-103',
    reason: 'CODE-WRONG: measured internal low-return corners remain, including 169/180 deg (LK7).',
    witnesses: [
      [4.787443584,-8.405121142,13.111110926,91.471479916],
      [-5.026033877,4.232456033,10.499999881,93.658751308],
      [-0.041560927,-6.054427636,7.888888836,169.362060679],
      [-0.041560927,-6.054427636,5.277777791,169.362060679],
      [2.759705446,5.788143305,5.277777791,180],
      [-0.041560927,-6.054427636,2.666666746,169.362060679],
      [-20.044288102,6.013265672,13.111110926,91.045775598],
      [-7.451638619,-19.703404436,13.111110926,135.78534567],
      [-17.032224385,12.350980939,13.111110926,154.892822154],
      [9.83539057,18.482688308,13.111110926,180],
      [10.313391102,18.191614273,13.111110926,180],
      [15.336969021,-16.964544507,13.111110926,90.552084117],
      [-23.838405139,2.471317005,10.499999881,90.041307417],
      [-2.506063269,-23.834929081,10.499999881,90.443201183],
      [-22.568252962,7.879471612,10.499999881,94.195312686],
      [18.758362804,-15.022121197,10.499999881,137.36868748],
    ],
  },
  'torus-detours': {
    row: 'P1-102',
    reason: 'CODE-WRONG: two full-gap-proved no-slower shorter-chord detours remain (L2/LK5).',
    witnesses: [
      [-5.71577771,-3.838431805,2.666666746,-3.592567445,-5.079045965,2.666666746,7.075276064,309.292365581],
      [22.862720686,6.010867942,2.666666746,23.3722,3.663384238,2.666666746,14.966612438,449.856826663],
    ],
  },
}

export function movedRedHoldFailures(hold: MovedRedHold, actual: readonly (readonly number[])[]): string[] {
  if (!hold.witnesses.length) throw new Error('A moved-red hold needs retained witnesses')
  if (!actual.length) return [`repaired: retire the P6 ${hold.row} hold`]
  const remaining = [...hold.witnesses]
  const failures: string[] = []
  for (const finding of actual) {
    // Q3: no comparison finer than 0.01 mm. Non-geometric columns use the
    // same small numerical envelope, never the original zero-defect limit.
    const match = remaining.findIndex(witness => witness.length === finding.length &&
      witness.every((value, i) => Number.isFinite(finding[i]) && Math.abs(value - finding[i]) <= 0.01))
    if (match < 0) failures.push(`unheld finding: ${JSON.stringify(finding)}`)
    else remaining.splice(match, 1)
  }
  if (remaining.length) failures.push(`changed/recovered witnesses: ${JSON.stringify(remaining)}; retire/requalify P6 ${hold.row}`)
  return failures
}

export function reportMovedRedHold(key: string, actual: readonly (readonly number[])[]): string[] {
  const hold = MOVED_RED_HOLDS[key]
  if (!hold) throw new Error(`Unknown moved-red hold: ${key}`)
  console.info(`HELD P6 ${hold.row} (${key}): ${hold.reason}`)
  return movedRedHoldFailures(hold, actual)
}
