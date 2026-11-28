// A floor pin owns its local skin. The independent bulk ladder owns axial
// depth: skipping the rest of a floor pin must never deepen the next bulk cut.
import { planLevels } from './levels';
import { CRITICAL_DEPTH_QUANTUM } from './criticalDepths';
import { frameOf } from './partField';
import { ZDexelField, remainingAbove } from '../stock';
import { offset, type Ring } from '../geom2d';

export interface RoughLevel {
  z: number;
  floorOnly: boolean;
}

export function planFloorLevels(stockTop: number, floor: number, stepdown: number, pins: readonly number[]): RoughLevel[] {
  const orderedPins = [...pins].sort((a, b) => b - a);
  const original = planLevels(stockTop, floor, stepdown, pins);
  // Preserve the existing bulk planes. Only a required face that adds less
  // than half a pass is local; the first surface still opens the raw stock cap.
  const localPins = original.filter((z, i) => Math.abs(z - orderedPins[0]) > 1e-6
    && pins.some(pin => Math.abs(pin - z) <= 1e-6)
    && (i ? original[i - 1] : stockTop) - z < stepdown / 2);
  const bulk: number[] = [];
  let above = stockTop;
  for (const z of original) {
    if (localPins.includes(z)) continue;
    // Skipping a local skim cannot deepen the next bulk cut. Add only the
    // bridge planes needed for that gap; retain the original lower target.
    const intervals = Math.max(1, Math.ceil((above - z) / stepdown - 1e-9));
    // A floor can serve a necessary bulk plane too. Reuse a required target
    // when it fits the remaining depth budget, rather than adding a nearby
    // bridge plus a separate floor skim. Only extra floor planes stay local.
    let cursor = above;
    for (let remaining = intervals; remaining > 1; remaining--) {
      const ideal = cursor - (cursor - z) / remaining;
      const candidates = localPins.filter(pin => pin < cursor - 1e-6 && pin > z + 1e-6
        && cursor - pin <= stepdown + 1e-6 && pin - z <= (remaining - 1) * stepdown + 1e-6);
      candidates.sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal) || a - b);
      cursor = candidates[0] ?? ideal;
      bulk.push(cursor);
    }
    bulk.push(z);
    above = z;
  }
  const levels = bulk.map(z => ({ z, floorOnly: false }));
  for (const z of localPins) {
    if (!bulk.some(plane => Math.abs(plane - z) <= 1e-6)) levels.push({ z, floorOnly: true });
  }
  const orderedLevels: RoughLevel[] = [];
  let skins: RoughLevel[] = [];
  for (const level of levels.sort((a, b) => b.z - a.z)) {
    if (level.floorOnly) skins.push(level);
    else {
      // Expose the floor's sides before skimming its skin. A floor is retained
      // model at the lower bulk plane, so that cut cannot remove the floor.
      orderedLevels.push(level);
      for (const skin of skins) orderedLevels.push(skin);
      skins = [];
    }
  }
  return orderedLevels;
}

/** Model faces in this layer band, grown for cutter clearance. Stock and the
 * retained model section are intersected by the caller, after this footprint
 * is formed; already-cleared columns can never become new work here. */
export function floorRegionAt(part: ZDexelField, z: number, upperZ: number, axialLeave: number, clearance: number): Ring[] {
  const tops = new Float32Array(part.top.length);
  for (let c = 0; c < tops.length; c++) {
    const height = part.top[c] + axialLeave;
    if (part.top[c] > part.bottom[c] && height >= z - CRITICAL_DEPTH_QUANTUM
      && height < upperZ - 1e-6) tops[c] = 1;
  }
  const mask = ZDexelField.fromColumnTops(frameOf(part), tops, 0, 1);
  const faces = remainingAbove(mask, .5);
  return faces.length && clearance > 0 ? offset(faces, clearance, { joinType: 'round' }) : faces;
}
