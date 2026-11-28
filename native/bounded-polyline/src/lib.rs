//! Value-only polyline selection. Caller tolerances and policy remain explicit.
use geometry_core::{js_max, js_min, norm2};
use std::cell::RefCell;
use std::collections::HashMap;

/// Policies: ordered segment (0), open infinite-line span (1), closed segment ring (2).
fn deviation(xy: &[f64], lo: usize, hi: usize, policy: u32) -> (f64, usize) {
    let n = xy.len() / 2;
    let (ax, ay) = (xy[2 * lo], xy[2 * lo + 1]);
    let (dx, dy) = (xy[2 * (hi % n)] - ax, xy[2 * (hi % n) + 1] - ay);
    let length_sq = dx * dx + dy * dy;
    let (mut progress, mut worst, mut index) = (0.0, if policy == 1 { -1.0 } else { 0.0 }, lo);
    for k in lo + 1..hi {
        let (px, py) = (xy[2 * k] - ax, xy[2 * k + 1] - ay);
        let distance = if policy == 1 {
            if length_sq < 1e-12 { norm2(px, py) }
            else { (px * dy - py * dx).abs() / length_sq.sqrt() }
        } else {
            let t = if policy == 0 {
                if length_sq == 0.0 { 0.0 }
                else { js_max(progress, js_min(1.0, (px * dx + py * dy) / length_sq)) }
            } else if length_sq > 1e-9 {
                js_max(0.0, js_min(1.0, (px * dx + py * dy) / length_sq))
            } else { 0.0 };
            progress = t;
            if policy == 0 {
                // Ordered matching rounds the absolute foot before subtraction.
                norm2(xy[2 * k] - (ax + t * dx), xy[2 * k + 1] - (ay + t * dy))
            } else { norm2(px - t * dx, py - t * dy) }
        };
        if distance > worst { worst = distance; index = k; }
    }
    (worst, index)
}

fn simplify(xy: &[f64], epsilon: f64, policy: u32, out: &mut Vec<u32>, base: usize) -> bool {
    let n = xy.len() / 2;
    let initial = out.len();
    if n <= 2 || policy != 0 && (n < 4 || policy == 2 && !(epsilon > 0.0)) {
        out.extend((0..n).map(|i| (base + i) as u32));
        return policy != 0;
    }
    let mut keep = vec![false; n];
    keep[0] = true;
    let mut spans = if policy == 2 {
        let (mut far, mut distance) = (0, -1.0);
        for i in 1..n {
            let d = norm2(xy[2 * i] - xy[0], xy[2 * i + 1] - xy[1]);
            if d > distance { far = i; distance = d; }
        }
        keep[far] = true;
        vec![(0, far), (far, n)]
    } else { keep[n - 1] = true; vec![(0, n - 1)] };
    while let Some((lo, hi)) = spans.pop() {
        if hi - lo < 2 { continue; }
        let (distance, index) = deviation(xy, lo, hi, policy);
        if distance > epsilon && index > lo && index < hi {
            keep[index] = true;
            spans.push((index, hi));
            spans.push((lo, index));
        }
    }
    out.extend((0..n).filter(|&i| keep[i]).map(|i| (base + i) as u32));
    if policy != 0 && out.len() - initial < 3 {
        out.truncate(initial);
        out.extend((0..n).map(|i| (base + i) as u32));
        return true;
    }
    false
}

#[derive(Default)]
struct State {
    floats: [Vec<f64>; 2], // XY upload, per-run tolerances
    integers: [Vec<u32>; 2], // vertex offsets, typed policy flags
    owners: HashMap<u32, Vec<f64>>,
    next: u32,
    kept: Vec<u32>,
    offsets: Vec<u32>,
    originals: Vec<u32>,
    worst: [f64; 2],
}
thread_local! { static STATE: RefCell<State> = RefCell::new(State::default()); }

#[no_mangle]
pub extern "C" fn bp_f64(slot: usize, length: usize) -> *mut f64 {
    STATE.with(|s| { let mut s = s.borrow_mut(); s.floats[slot].resize(length, 0.0); s.floats[slot].as_mut_ptr() })
}
#[no_mangle]
pub extern "C" fn bp_u32(slot: usize, length: usize) -> *mut u32 {
    STATE.with(|s| { let mut s = s.borrow_mut(); s.integers[slot].resize(length, 0); s.integers[slot].as_mut_ptr() })
}
#[no_mangle]
pub extern "C" fn bp_create() -> u32 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        if s.floats[0].len() % 2 != 0 { return 0; }
        let Some(id) = s.next.checked_add(1) else { return 0; };
        s.next = id;
        let xy = std::mem::take(&mut s.floats[0]);
        s.owners.insert(id, xy);
        id
    })
}
#[no_mangle]
pub extern "C" fn bp_release(id: u32) { STATE.with(|s| { s.borrow_mut().owners.remove(&id); }); }

// Status: 1 disposed revision, 2 malformed batch, 3 negative ordered tolerance.
#[no_mangle]
pub extern "C" fn bp_simplify(id: u32) -> u32 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        let State { floats, integers, owners, kept, offsets, originals, .. } = &mut *s;
        let Some(xy) = owners.get(&id) else { return 1; };
        let (runs, flags, eps) = (&integers[0], &integers[1], &floats[1]);
        if runs.is_empty() || runs[0] != 0 || runs.last().copied() != Some((xy.len() / 2) as u32)
            || runs.windows(2).any(|r| r[0] > r[1]) || flags.len() + 1 != runs.len()
            || eps.len() != flags.len() || flags.iter().any(|&p| p > 2) { return 2; }
        if flags.iter().enumerate().any(|(i, &p)| p == 0 && eps[i] < 0.0 && runs[i+1] - runs[i] > 2) { return 3; }
        kept.clear(); offsets.clear(); originals.clear(); offsets.push(0);
        for i in 0..flags.len() {
            originals.push(simplify(&xy[2 * runs[i] as usize..2 * runs[i+1] as usize], eps[i], flags[i], kept, runs[i] as usize) as u32);
            offsets.push(kept.len() as u32);
        }
        0
    })
}
#[no_mangle]
pub extern "C" fn bp_deviation(id: u32, lo: usize, hi: usize) -> *const f64 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        let xy = s.owners.get(&id)?;
        if lo > hi || hi >= xy.len() / 2 { return None; }
        let (distance, index) = deviation(xy, lo, hi, 0);
        s.worst = [distance, index as f64];
        Some(s.worst.as_ptr())
    }).unwrap_or(std::ptr::null())
}
#[no_mangle]
pub extern "C" fn bp_kept() -> *const u32 { STATE.with(|s| s.borrow().kept.as_ptr()) }
#[no_mangle]
pub extern "C" fn bp_offsets() -> *const u32 { STATE.with(|s| s.borrow().offsets.as_ptr()) }

#[no_mangle]
pub extern "C" fn bp_originals() -> *const u32 { STATE.with(|s| s.borrow().originals.as_ptr()) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ordered_reversal_and_strict_threshold() {
        let xy = [0.0, 0.0, 2.0, 0.0, 1.0, 0.0, 3.0, 0.0];
        let mut out = Vec::new();
        simplify(&xy, 0.5, 0, &mut out, 0);
        assert_eq!(out, vec![0, 1, 2, 3]);
        out.clear(); simplify(&[0.0, 0.0, 1.0, 0.5, 2.0, 0.0], 0.5, 0, &mut out, 0);
        assert_eq!(out, vec![0, 2]);
    }
    #[test]
    fn minimum_ring_fallback_and_unordered_line() {
        let xy = [0.0, 0.0, 2.0, 0.0, 1.0, 0.0, 3.0, 0.0];
        for policy in [1, 2] {
            let mut out = Vec::new(); simplify(&xy, 10.0, policy, &mut out, 7);
            assert_eq!(out, vec![7, 8, 9, 10]);
        }
    }
}
