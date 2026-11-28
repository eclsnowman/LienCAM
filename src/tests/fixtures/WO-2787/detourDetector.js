// WO-2787: the keep-down detour detector, shared by the positive control (a recorded
// pre-WO-2752 stream) and the production check, so one classifier is proven to fire and
// then run on production. The metric and the family thresholds are WO-1205's, unchanged
// (src/tests/evidence/WO-1205/browser-replay.js).

export const pathLength = (points) => points.slice(1).reduce((sum, point, index) => sum + Math.hypot(
  point.x - points[index].x,
  point.y - points[index].y,
), 0)

const isCutting = (pass) => pass.type === 'cut' || pass.type === 'wallfollow' || pass.type === 'finish'

/** The detector's whole input for one ride: its points and the next cut's first two points. */
export const rideSample = (passes, passIndex) => {
  const returnPoints = passes[passIndex].points
  let points = returnPoints
  let nextCutHead = null
  for (const pass of passes.slice(passIndex + 1)) {
    // Owner 2026-11-08 C10a: the approach includes its fed leads. Comparing
    // the return's old tangent with the cut AFTER those curves invents a
    // reversal. Judge the actual handoff of the complete approach to the cut.
    if (pass.type === 'lead') points = [...points, ...pass.points]
    else if (isCutting(pass)) { nextCutHead = pass.points.slice(0, 2); break }
    else break
  }
  return { points, returnPoints, nextCutHead }
}

export const rideMetric = ({ points, nextCutHead }) => {
  const lengthMm = pathLength(points)
  const first = points[0]
  const last = points[points.length - 1]
  const displacementMm = Math.hypot(last.x - first.x, last.y - first.y)
  const routeInto = points.length > 1
    ? { x: last.x - points[points.length - 2].x, y: last.y - points[points.length - 2].y }
    : null
  const nextOut = nextCutHead?.length > 1
    ? { x: nextCutHead[1].x - nextCutHead[0].x, y: nextCutHead[1].y - nextCutHead[0].y }
    : null
  const rejoinDeg = routeInto && nextOut
    ? Math.acos(Math.max(-1, Math.min(1,
      (routeInto.x * nextOut.x + routeInto.y * nextOut.y)
      / (Math.hypot(routeInto.x, routeInto.y) * Math.hypot(nextOut.x, nextOut.y)),
    ))) * 180 / Math.PI
    : null
  return { points: points.length, lengthMm, displacementMm, progressRatio: lengthMm / displacementMm, rejoinDeg }
}

// The named family is a conjunction, not a length cap: it both detours by more than
// 10% and rejoins against the next cut by more than 165 degrees.
export const isOutAndBackDetour = (ride) => ride.progressRatio > 1.1 && ride.rejoinDeg > 165

/** The family census the positive control is pinned on. */
export const detourFamilies = (rides) => ({
  routedRides: rides.length,
  outAndBackDetours: rides.filter(isOutAndBackDetour).length,
  longForwardRoutes: rides.filter((ride) => ride.progressRatio > 2 && ride.rejoinDeg < 5).length,
  lowStretchNearReversals: rides.filter((ride) => ride.progressRatio < 1.01 && ride.rejoinDeg > 175).length,
})

/** Routed loopback rides of one engine result, as detector inputs. */
export const routedRideSamples = (result) => {
  const routed = new Set(result.routedLoopbackPassIndices)
  return result.passes.flatMap((pass, passIndex) =>
    pass.type === 'loopback' && routed.has(passIndex) ? [{ pass: passIndex, ...rideSample(result.passes, passIndex) }] : [])
}

/** WO-1194's corpus asked for the stream it was recorded on (WO-1896 swapped the labels). */
export const legacyDirection = (recorded) =>
  recorded === 'climb' ? 'conventional' : recorded === 'conventional' ? 'climb' : recorded
