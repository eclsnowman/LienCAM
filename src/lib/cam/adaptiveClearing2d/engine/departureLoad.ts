// SPDX-License-Identifier: Apache-2.0
// P1-T4a (spec T2, Architect ruling 11-11): the cutter's LOAD stays inside a normal cut's.
//
// A pass that starts planted on a wall leaves it along a gentle departure fillet (the
// walker's departure head, emitted as a 'lead'). Its steps take the thick wall band and are
// allowed up to the ride cap (1.5 x stepover of width), above the cut's own load. Holding
// their WIDTH down instead bends the path and moved every later pass: retracts rose on every
// fixture tried. So the path stays exactly as planned and the FEED carries the load: on a
// departure step that takes more than a normal cut, the feed drops in proportion, so
// engagement x feed never exceeds the normal cut's. Never below the minimum chip load: the
// tool library has no chip-load floor, so half the cutting feed.

/** Load of the departure step that ENDS at this point, as a multiple of the normal cut's. */
export const DEPARTURE_POINT_LOAD = new WeakMap<object, number>()

/** Per emitted point of a departure 'lead' pass: the load ratio of the step ending there. */
export const DEPARTURE_LEAD_LOADS = new WeakMap<object, number[]>()

export const DEPARTURE_FEED_FLOOR_FRACTION = 0.5

/** The feed for a departure step whose load is `ratio` x the normal cut's. */
export function departureFeed(cutFeed: number, baseFeed: number, ratio: number | undefined): number {
  if (!(ratio !== undefined && ratio > 1) || !(cutFeed > 0)) return baseFeed
  return Math.min(baseFeed, Math.max(cutFeed * DEPARTURE_FEED_FLOOR_FRACTION, cutFeed / ratio))
}

/** P4-2 (G21): a lead the planner cut where a wall ride starts or ends pinned against standing
 *  stock (processFeature pinnedFilletLeads). It is one circular fillet, so emit writes it as a
 *  native arc (G2/G3). */
export const PINNED_FILLET_LEADS = new WeakSet<object>()

/** P4-41: a lead the tool feeds straight from where it stands, because the clear-air landing
 *  the lift-landing gate picked for it is the tool's own position (the 2 mm rise and drop was
 *  dropped). It is the same bounded engage as the lead after a clear-air landing link, so emit
 *  feeds it at leadInRate, as it does that one. */
export const CLEAR_AIR_STAYED_LEADS = new WeakSet<object>()
