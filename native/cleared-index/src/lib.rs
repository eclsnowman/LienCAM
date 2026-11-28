// WO-3339: the adaptive planner's cleared-area index, in Rust (wasm32-unknown-unknown).
//
// The engage walker's disk bite and the lift-landing gate's uncut fraction both ask one
// question: how much of a small polygon P (a tool disk, or the disk clipped to the cut
// region) lies outside the cleared set C? The planner used to answer it with a Clipper
// Boolean of P against C, copying all of C into Clipper's memory every time; C grows with
// every pass, so each probe cost O(cleared) and a level cost O(passes^2) (WO-3336 H1/H2).
//
// Here C is copied in ONCE per cleared state and indexed: a uniform grid of its edges
// (CSR). A query touches only the C edges in the cells under P's box and returns
//   area(P), area(P n C)      by Green's theorem: the boundary of P n C is
//                             (dP inside C) + (dC inside P), each edge split at its
//                             crossings with the other set, kept by even-odd parity;
//   the error length L        perimeter(P) + length of C's edges near P, which bounds how
//                             far Clipper's grid-rounded answer can sit from this exact one;
//   proof flags               whether dP comes near dC at all, whether every P loop starts
//                             inside C, whether any C boundary lies inside P, and whether a
//                             hole could appear in P - C (the bite convention sums |loop|).
// The caller (src/lib/cam/geometry/clipper/clearedIndex.ts) decides a threshold verdict
// from these only when it is the verdict Clipper would give, and asks Clipper otherwise.
// Any configuration this code cannot classify robustly (a crossing at a vertex, collinear
// overlapping edges, a P loop starting on dC) reports UNDECIDED and goes to Clipper.
//
// Memory: the JS side writes flat buffers through stage_f64 / stage_i32 and reads OUT.
// Coordinates are taken relative to a local origin (P's first vertex) so the Green sums do
// not cancel large absolute coordinates.
#![allow(static_mut_refs)]
#![allow(clippy::missing_safety_doc)]

struct Index {
    xy: Vec<f64>,
    edge_end: Vec<u32>,
    edge_loop: Vec<u32>,
    loop_area: Vec<f64>,
    loop_box: Vec<[f64; 4]>,
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
    cell: f64,
    nx: usize,
    ny: usize,
    cell_start: Vec<u32>,
    cell_edges: Vec<u32>,
    stamp: Vec<u32>,
    stamp_n: u32,
}

static mut INDEXES: Vec<Option<Index>> = Vec::new();
/// 0: query xy, 1: build xy
static mut STAGE_F64: [Vec<f64>; 2] = [Vec::new(), Vec::new()];
/// 0: query loop starts, 1: build loop starts
static mut STAGE_I32: [Vec<i32>; 2] = [Vec::new(), Vec::new()];
static mut OUT: [f64; 16] = [0.0; 16];
static mut CAND: Vec<u32> = Vec::new();
static mut PIECES: Vec<f64> = Vec::new();

/// A crossing or touch closer than this (mm) to a segment end, or a parallel pair closer
/// than this, is a configuration the parity walk cannot classify robustly: UNDECIDED.
/// Far below Clipper's 1e-4 mm grid, far above f64 noise at CAM coordinates.
const EPS_DIST: f64 = 1e-7;
/// Clipper's Boolean grid. clipperEngine asks for PREC = 4 decimal places; Clipper2's ClipperD
/// turns that into a power-of-two scale, 2^(ilogb(10^4) + 1) = 2^14, so its Booleans round
/// every input to multiples of 2^-14 mm and return exact multiples of it (measured: every
/// vertex of a returned disk is its input rounded to 2^-14, and the areas agree to the bit).
const GRID_SCALE: f64 = 16384.0;

/// Clipper's view of a coordinate: x * scale rounded to the integer grid (std::round, half
/// away from zero, as f64::round), back in mm exactly (the scale is a power of two).
#[inline(always)]
fn snap(v: f64) -> f64 {
    (v * GRID_SCALE).round() / GRID_SCALE
}

#[no_mangle]
pub unsafe extern "C" fn stage_f64(kind: u32, n: u32) -> *mut f64 {
    let v = &mut STAGE_F64[(kind as usize).min(1)];
    v.clear();
    v.resize(n as usize, 0.0);
    v.as_mut_ptr()
}

#[no_mangle]
pub unsafe extern "C" fn stage_i32(kind: u32, n: u32) -> *mut i32 {
    let v = &mut STAGE_I32[(kind as usize).min(1)];
    v.clear();
    v.resize(n as usize, 0);
    v.as_mut_ptr()
}

#[no_mangle]
pub unsafe extern "C" fn out_ptr() -> *mut f64 {
    OUT.as_mut_ptr()
}

fn signed_area(xy: &[f64], from: usize, to: usize) -> f64 {
    if to <= from {
        return 0.0;
    }
    let (ox, oy) = (xy[2 * from], xy[2 * from + 1]);
    let mut a = 0.0;
    let mut j = to - 1;
    for i in from..to {
        a += (xy[2 * j] - ox) * (xy[2 * i + 1] - oy) - (xy[2 * i] - ox) * (xy[2 * j + 1] - oy);
        j = i;
    }
    a / 2.0
}

/// Build an index over the staged loops (build xy + build starts, `n_loops + 1` starts).
/// Returns a handle > 0, or 0 when there is nothing to index.
#[no_mangle]
pub unsafe extern "C" fn index_build(n_loops: u32, cell: f64) -> u32 {
    // the cleared set as Clipper sees it: every vertex on its grid
    let xy: Vec<f64> = STAGE_F64[1].iter().map(|&v| snap(v)).collect();
    let starts = &STAGE_I32[1];
    let n_loops = n_loops as usize;
    if starts.len() < n_loops + 1 || !(cell > 0.0) {
        return 0;
    }
    let total = starts[n_loops] as usize;
    if total == 0 || xy.len() < 2 * total {
        return 0;
    }
    let mut edge_end = vec![0u32; total];
    let mut edge_loop = vec![0u32; total];
    let mut loop_area = vec![0.0; n_loops];
    let mut loop_box = vec![[0.0; 4]; n_loops];
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for k in 0..n_loops {
        let (s, e) = (starts[k] as usize, starts[k + 1] as usize);
        let mut b = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
        for i in s..e {
            edge_end[i] = if i + 1 < e { (i + 1) as u32 } else { s as u32 };
            edge_loop[i] = k as u32;
            let (x, y) = (xy[2 * i], xy[2 * i + 1]);
            b[0] = b[0].min(x);
            b[1] = b[1].min(y);
            b[2] = b[2].max(x);
            b[3] = b[3].max(y);
        }
        loop_area[k] = signed_area(&xy, s, e);
        loop_box[k] = b;
        min_x = min_x.min(b[0]);
        min_y = min_y.min(b[1]);
        max_x = max_x.max(b[2]);
        max_y = max_y.max(b[3]);
    }
    if !(min_x.is_finite() && min_y.is_finite() && max_x.is_finite() && max_y.is_finite()) {
        return 0;
    }
    // Keep the grid proportional to the edge count: a huge box with a fine cell would
    // otherwise allocate cells nobody visits.
    let mut cell = cell;
    let cap = 4 * total + 4096;
    loop {
        let nx = ((max_x - min_x) / cell).ceil() as usize + 1;
        let ny = ((max_y - min_y) / cell).ceil() as usize + 1;
        if nx.saturating_mul(ny) <= cap {
            break;
        }
        cell *= 1.5;
    }
    let nx = (((max_x - min_x) / cell).ceil() as usize + 1).max(1);
    let ny = (((max_y - min_y) / cell).ceil() as usize + 1).max(1);
    let gx = |x: f64| -> usize { (((x - min_x) / cell).floor().max(0.0) as usize).min(nx - 1) };
    let gy = |y: f64| -> usize { (((y - min_y) / cell).floor().max(0.0) as usize).min(ny - 1) };
    let mut counts = vec![0u32; nx * ny + 1];
    for e in 0..total {
        let j = edge_end[e] as usize;
        let (x0, x1) = (gx(xy[2 * e].min(xy[2 * j])), gx(xy[2 * e].max(xy[2 * j])));
        let (y0, y1) = (gy(xy[2 * e + 1].min(xy[2 * j + 1])), gy(xy[2 * e + 1].max(xy[2 * j + 1])));
        for cy in y0..=y1 {
            for cx in x0..=x1 {
                counts[cy * nx + cx + 1] += 1;
            }
        }
    }
    for c in 0..nx * ny {
        counts[c + 1] += counts[c];
    }
    let mut cell_edges = vec![0u32; counts[nx * ny] as usize];
    let mut fill: Vec<u32> = counts[..nx * ny].to_vec();
    for e in 0..total {
        let j = edge_end[e] as usize;
        let (x0, x1) = (gx(xy[2 * e].min(xy[2 * j])), gx(xy[2 * e].max(xy[2 * j])));
        let (y0, y1) = (gy(xy[2 * e + 1].min(xy[2 * j + 1])), gy(xy[2 * e + 1].max(xy[2 * j + 1])));
        for cy in y0..=y1 {
            for cx in x0..=x1 {
                let c = cy * nx + cx;
                cell_edges[fill[c] as usize] = e as u32;
                fill[c] += 1;
            }
        }
    }
    let index = Index {
        xy,
        edge_end,
        edge_loop,
        loop_area,
        loop_box,
        min_x,
        min_y,
        max_x,
        max_y,
        cell,
        nx,
        ny,
        cell_start: counts,
        cell_edges,
        stamp: vec![0; total],
        stamp_n: 0,
    };
    for (slot, v) in INDEXES.iter_mut().enumerate() {
        if v.is_none() {
            *v = Some(index);
            return (slot + 1) as u32;
        }
    }
    INDEXES.push(Some(index));
    INDEXES.len() as u32
}

#[no_mangle]
pub unsafe extern "C" fn index_free(handle: u32) {
    if handle >= 1 && (handle as usize) <= INDEXES.len() {
        INDEXES[handle as usize - 1] = None;
    }
}

/// Number of live indexes (leak probes).
#[no_mangle]
pub unsafe extern "C" fn index_count() -> u32 {
    INDEXES.iter().filter(|v| v.is_some()).count() as u32
}

impl Index {
    fn cx(&self, x: f64) -> usize {
        (((x - self.min_x) / self.cell).floor().max(0.0) as usize).min(self.nx - 1)
    }
    fn cy(&self, y: f64) -> usize {
        (((y - self.min_y) / self.cell).floor().max(0.0) as usize).min(self.ny - 1)
    }

    /// Even-odd inside test of (x, y) against C: a ray to +x crosses only edges registered
    /// in the cells of the point's row from its column rightwards. None when the point lies
    /// within EPS_DIST of an edge the ray meets (the answer would be a coin toss).
    fn inside(&mut self, x: f64, y: f64) -> Option<bool> {
        if y < self.min_y || y > self.max_y || x > self.max_x {
            return Some(false);
        }
        self.stamp_n = self.stamp_n.wrapping_add(1);
        if self.stamp_n == 0 {
            self.stamp.iter_mut().for_each(|s| *s = 0);
            self.stamp_n = 1;
        }
        let stamp = self.stamp_n;
        let row = self.cy(y);
        let mut inside = false;
        for col in self.cx(x)..self.nx {
            let c = row * self.nx + col;
            for k in self.cell_start[c] as usize..self.cell_start[c + 1] as usize {
                let e = self.cell_edges[k] as usize;
                if self.stamp[e] == stamp {
                    continue;
                }
                self.stamp[e] = stamp;
                let j = self.edge_end[e] as usize;
                let (xi, yi, xj, yj) = (self.xy[2 * e], self.xy[2 * e + 1], self.xy[2 * j], self.xy[2 * j + 1]);
                if seg_dist2(x, y, xi, yi, xj, yj) <= EPS_DIST * EPS_DIST {
                    return None;
                }
                if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi {
                    inside = !inside;
                }
            }
        }
        Some(inside)
    }
}

fn seg_dist2(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let (ex, ey) = (bx - ax, by - ay);
    let l2 = ex * ex + ey * ey;
    let t = if l2 > 0.0 { (((px - ax) * ex + (py - ay) * ey) / l2).clamp(0.0, 1.0) } else { 0.0 };
    let (dx, dy) = (ax + ex * t - px, ay + ey * t - py);
    dx * dx + dy * dy
}

/// Squared distance between segments a0a1 and b0b1 that do not properly cross.
fn seg_seg_dist2(a0x: f64, a0y: f64, a1x: f64, a1y: f64, b0x: f64, b0y: f64, b1x: f64, b1y: f64) -> f64 {
    seg_dist2(a0x, a0y, b0x, b0y, b1x, b1y)
        .min(seg_dist2(a1x, a1y, b0x, b0y, b1x, b1y))
        .min(seg_dist2(b0x, b0y, a0x, a0y, a1x, a1y))
        .min(seg_dist2(b1x, b1y, a0x, a0y, a1x, a1y))
}

fn even_odd(x: f64, y: f64, xy: &[f64], starts: &[i32]) -> bool {
    let mut inside = false;
    for k in 0..starts.len() - 1 {
        let (a, b) = (starts[k] as usize, starts[k + 1] as usize);
        if b == a {
            continue;
        }
        let mut j = b - 1;
        for i in a..b {
            let (yi, yj) = (xy[2 * i + 1], xy[2 * j + 1]);
            if (yi > y) != (yj > y) {
                let (xi, xj) = (xy[2 * i], xy[2 * j]);
                if x < (xj - xi) * (y - yi) / (yj - yi) + xi {
                    inside = !inside;
                }
            }
            j = i;
        }
    }
    inside
}

fn sort_small(v: &mut [f64]) {
    for a in 1..v.len() {
        let x = v[a];
        let mut b = a;
        while b > 0 && v[b - 1] > x {
            v[b] = v[b - 1];
            b -= 1;
        }
        v[b] = x;
    }
}

/// Length of segment a->b inside box [x0, x1] x [y0, y1] (Liang-Barsky).
fn clipped_len(ax: f64, ay: f64, bx: f64, by: f64, x0: f64, y0: f64, x1: f64, y1: f64) -> f64 {
    let (dx, dy) = (bx - ax, by - ay);
    let (mut t0, mut t1) = (0.0f64, 1.0f64);
    for (p, q) in [(-dx, ax - x0), (dx, x1 - ax), (-dy, ay - y0), (dy, y1 - ay)] {
        if p == 0.0 {
            if q < 0.0 {
                return 0.0;
            }
        } else {
            let r = q / p;
            if p < 0.0 {
                t0 = t0.max(r);
            } else {
                t1 = t1.min(r);
            }
        }
    }
    if t1 <= t0 {
        0.0
    } else {
        (t1 - t0) * (dx * dx + dy * dy).sqrt()
    }
}

/// One edge pair: P edge (x0, y0) + t (dx, dy), C edge (ax, ay) -> (bx, by).
/// Returns Err(()) for a configuration the parity rules cannot classify robustly (the
/// edges meet at or near an end of either, or run nearly parallel and close), Ok(Some(t))
/// for a proper crossing at t on the P edge, Ok(None) for no crossing.
/// `near` is raised when the two segments come within `pad` of each other.
#[inline(always)]
#[allow(clippy::too_many_arguments)]
fn pair(x0: f64, y0: f64, dx: f64, dy: f64, plen: f64, ax: f64, ay: f64, bx: f64, by: f64, pad: f64, near: &mut bool) -> Result<Option<f64>, ()> {
    let (ex, ey) = (bx - ax, by - ay);
    let clen = (ex * ex + ey * ey).sqrt();
    if clen == 0.0 {
        return Ok(None);
    }
    let den = dx * ey - dy * ex;
    // slack (mm) for "at an end": EPS_DIST plus the rounding of t and u at this scale
    let slack = EPS_DIST + 1e-9 * (plen + clen);
    if den.abs() < 1e-6 * plen * clen {
        // nearly parallel: t and u are not trustworthy; close means undecidable
        let d2 = seg_seg_dist2(x0, y0, x0 + dx, y0 + dy, ax, ay, bx, by);
        let lim = slack + 1e-6 * (plen + clen);
        if d2 <= lim * lim {
            return Err(());
        }
        if d2 <= pad * pad {
            *near = true;
        }
        return Ok(None);
    }
    let (fx, fy) = (ax - x0, ay - y0);
    let t = (fx * ey - fy * ex) / den;
    let u = (fx * dy - fy * dx) / den;
    let (tt, tu) = (slack / plen, slack / clen);
    if t > -tt && t < 1.0 + tt && u > -tu && u < 1.0 + tu {
        if t > tt && t < 1.0 - tt && u > tu && u < 1.0 - tu {
            *near = true;
            return Ok(Some(t));
        }
        return Err(());
    }
    if pad > 0.0 && !*near && seg_seg_dist2(x0, y0, x0 + dx, y0 + dy, ax, ay, bx, by) <= pad * pad {
        *near = true;
    }
    Ok(None)
}

const OUT_AREA_P: usize = 0;
const OUT_INTER: usize = 1;
const OUT_ERR_LEN: usize = 2;
const OUT_NEAR: usize = 3;
const OUT_ALL_STARTS_INSIDE: usize = 4;
const OUT_C_IN_P: usize = 5;
const OUT_HOLE_RISK: usize = 6;
const OUT_CANDIDATES: usize = 7;
const OUT_MAX_COORD: usize = 8;
const OUT_CROSS_ERR: usize = 9;
const OUT_BOX_CROSS_LEN: usize = 11;
const OUT_CROSSINGS: usize = 12;

/// Query the staged P (query xy + query starts, `n_loops + 1` starts) against index
/// `handle`. Returns 0 with OUT filled, 1 UNDECIDED (ask Clipper), -1 bad handle/input.
/// (box_x0, box_y0, box_x1, box_y1): the box the caller's Clipper reference clips C to
/// (NaN for none); the C edges near P that leave it are reported in OUT_BOX_CROSS_LEN.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn index_query(handle: u32, n_loops: u32, pad: f64, box_x0: f64, box_y0: f64, box_x1: f64, box_y1: f64) -> i32 {
    if handle < 1 || handle as usize > INDEXES.len() {
        return -1;
    }
    let idx = match INDEXES[handle as usize - 1].as_mut() {
        Some(i) => i,
        None => return -1,
    };
    // P as Clipper sees it
    for v in STAGE_F64[0].iter_mut() {
        *v = snap(*v);
    }
    let pxy: &[f64] = &STAGE_F64[0];
    let ps: &[i32] = &STAGE_I32[0][..(n_loops as usize + 1).min(STAGE_I32[0].len())];
    if ps.len() < 2 || pxy.len() < 2 * ps[ps.len() - 1] as usize || ps[ps.len() - 1] == 0 {
        return -1;
    }
    OUT = [0.0; 16];
    let (ox, oy) = (pxy[0], pxy[1]);
    let (mut p_min_x, mut p_min_y, mut p_max_x, mut p_max_y) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut max_coord: f64 = 0.0;
    let n_p = ps[ps.len() - 1] as usize;
    for i in 0..n_p {
        let (x, y) = (pxy[2 * i], pxy[2 * i + 1]);
        p_min_x = p_min_x.min(x);
        p_max_x = p_max_x.max(x);
        p_min_y = p_min_y.min(y);
        p_max_y = p_max_y.max(y);
        max_coord = max_coord.max(x.abs()).max(y.abs());
    }
    // P's own area and perimeter; a P loop of negative area is a hole: P - C could keep it
    // as a hole, which the bite convention (sum of |loop|) counts positive. Clipper decides.
    let mut area_p = 0.0;
    let mut perim_p = 0.0;
    let mut hole_risk = false;
    for k in 0..ps.len() - 1 {
        let (s, e) = (ps[k] as usize, ps[k + 1] as usize);
        if signed_area(pxy, s, e) < 0.0 {
            hole_risk = true;
        }
        // P's area on the grid (the values a Boolean result returns P's vertices as)
        let mut a = 0.0;
        let mut j = e - 1;
        for i in s..e {
            a += (pxy[2 * j] - ox) * (pxy[2 * i + 1] - oy) - (pxy[2 * i] - ox) * (pxy[2 * j + 1] - oy);
            j = i;
        }
        area_p += a / 2.0;
        let mut j = e - 1;
        for i in s..e {
            perim_p += ((pxy[2 * i] - pxy[2 * j]).powi(2) + (pxy[2 * i + 1] - pxy[2 * j + 1]).powi(2)).sqrt();
            j = i;
        }
    }
    let (bx0, by0, bx1, by1) = (p_min_x - pad, p_min_y - pad, p_max_x + pad, p_max_y + pad);
    // candidate C edges: those registered in the cells under P's padded box
    let overlaps = !(bx1 < idx.min_x || bx0 > idx.max_x || by1 < idx.min_y || by0 > idx.max_y);
    let mut n_cand = 0usize;
    if CAND.len() < idx.edge_end.len() {
        CAND.resize(idx.edge_end.len(), 0);
    }
    if PIECES.len() < 4096 {
        PIECES.resize(4096, 0.0);
    }
    if overlaps {
        idx.stamp_n = idx.stamp_n.wrapping_add(1);
        if idx.stamp_n == 0 {
            idx.stamp.iter_mut().for_each(|s| *s = 0);
            idx.stamp_n = 1;
        }
        let stamp = idx.stamp_n;
        let (gx0, gx1, gy0, gy1) = (idx.cx(bx0), idx.cx(bx1), idx.cy(by0), idx.cy(by1));
        for gy in gy0..=gy1 {
            for gx in gx0..=gx1 {
                let c = gy * idx.nx + gx;
                for k in idx.cell_start[c] as usize..idx.cell_start[c + 1] as usize {
                    let e = idx.cell_edges[k];
                    if idx.stamp[e as usize] != stamp {
                        idx.stamp[e as usize] = stamp;
                        CAND[n_cand] = e;
                        n_cand += 1;
                    }
                }
            }
        }
    }
    let mut err_len = perim_p;
    let mut box_cross_len = 0.0;
    let has_box = !(box_x0.is_nan() || box_y0.is_nan() || box_x1.is_nan() || box_y1.is_nan());
    let off_box = |x: f64, y: f64| -> bool { x <= box_x0 || x >= box_x1 || y <= box_y0 || y >= box_y1 };
    for q in 0..n_cand {
        let ce = CAND[q] as usize;
        let ce1 = idx.edge_end[ce] as usize;
        let (ax, ay, bx, by) = (idx.xy[2 * ce], idx.xy[2 * ce + 1], idx.xy[2 * ce1], idx.xy[2 * ce1 + 1]);
        let near_len = clipped_len(ax, ay, bx, by, bx0, by0, bx1, by1);
        err_len += near_len;
        if has_box && (off_box(ax, ay) || off_box(bx, by)) {
            box_cross_len += near_len;
        }
        max_coord = max_coord.max(ax.abs()).max(ay.abs());
        // a C outer loop wholly inside P's padded box could sit inside P untouched: a hole
        let k = idx.edge_loop[ce] as usize;
        let lb = idx.loop_box[k];
        if idx.loop_area[k] > 0.0 && lb[0] >= bx0 && lb[2] <= bx1 && lb[1] >= by0 && lb[3] <= by1 {
            hole_risk = true;
        }
    }
    let mut near = false;
    let mut cross_err = 0.0;
    let mut crossings = 0u32;
    let mut all_starts_inside = true;
    let mut acc = 0.0f64;
    // (1) dP inside C: a parity walk along each P loop
    for k in 0..ps.len() - 1 {
        let (s, e) = (ps[k] as usize, ps[k + 1] as usize);
        let mut inside = match idx.inside(pxy[2 * s], pxy[2 * s + 1]) {
            Some(v) => v,
            None => return 1,
        };
        if !inside {
            all_starts_inside = false;
        }
        let start_inside = inside;
        for i in s..e {
            let j = if i + 1 < e { i + 1 } else { s };
            let (x0, y0) = (pxy[2 * i], pxy[2 * i + 1]);
            let (dx, dy) = (pxy[2 * j] - x0, pxy[2 * j + 1] - y0);
            let plen = (dx * dx + dy * dy).sqrt();
            if plen == 0.0 {
                continue;
            }
            let (e_min_x, e_max_x) = if dx < 0.0 { (x0 + dx, x0) } else { (x0, x0 + dx) };
            let (e_min_y, e_max_y) = if dy < 0.0 { (y0 + dy, y0) } else { (y0, y0 + dy) };
            let mut n = 0usize;
            for q in 0..n_cand {
                let ce = CAND[q] as usize;
                let ce1 = idx.edge_end[ce] as usize;
                let (ax, ay, bx, by) = (idx.xy[2 * ce], idx.xy[2 * ce + 1], idx.xy[2 * ce1], idx.xy[2 * ce1 + 1]);
                if (ax < e_min_x - pad && bx < e_min_x - pad) || (ax > e_max_x + pad && bx > e_max_x + pad)
                    || (ay < e_min_y - pad && by < e_min_y - pad) || (ay > e_max_y + pad && by > e_max_y + pad) {
                    continue;
                }
                match pair(x0, y0, dx, dy, plen, ax, ay, bx, by, pad, &mut near) {
                    Err(()) => return 1,
                    Ok(Some(t)) => {
                        cross_err += plen + ((bx - ax) * (bx - ax) + (by - ay) * (by - ay)).sqrt();
                        crossings += 1;
                        if n >= PIECES.len() {
                            return 1;
                        }
                        PIECES[n] = t;
                        n += 1;
                    }
                    Ok(None) => {}
                }
            }
            sort_small(&mut PIECES[..n]);
            let mut t0 = 0.0;
            for a in 0..=n {
                let t1 = if a < n { PIECES[a] } else { 1.0 };
                if inside && t1 > t0 {
                    // a piece's ends: an input vertex comes back as itself (on the grid), a
                    // crossing as Clipper's rounding of it (bounded by OUT_CROSS_ERR)
                    let (ax, ay) = if a == 0 { (x0 - ox, y0 - oy) } else { (x0 + dx * t0 - ox, y0 + dy * t0 - oy) };
                    let (bx, by) = if a == n { (pxy[2 * j] - ox, pxy[2 * j + 1] - oy) } else { (x0 + dx * t1 - ox, y0 + dy * t1 - oy) };
                    acc += ax * by - bx * ay;
                }
                if a < n {
                    inside = !inside;
                }
                t0 = t1;
            }
        }
        if inside != start_inside {
            return 1;
        }
    }
    // (2) dC inside P: only the candidate edges can be inside P
    let mut c_in_p = 0u32;
    for q in 0..n_cand {
        let ce = CAND[q] as usize;
        let ce1 = idx.edge_end[ce] as usize;
        let (x0, y0) = (idx.xy[2 * ce], idx.xy[2 * ce + 1]);
        let (dx, dy) = (idx.xy[2 * ce1] - x0, idx.xy[2 * ce1 + 1] - y0);
        if x0.max(x0 + dx) < p_min_x || x0.min(x0 + dx) > p_max_x || y0.max(y0 + dy) < p_min_y || y0.min(y0 + dy) > p_max_y {
            continue;
        }
        let clen = (dx * dx + dy * dy).sqrt();
        if clen == 0.0 {
            continue;
        }
        let (e_min_x, e_max_x) = if dx < 0.0 { (x0 + dx, x0) } else { (x0, x0 + dx) };
        let (e_min_y, e_max_y) = if dy < 0.0 { (y0 + dy, y0) } else { (y0, y0 + dy) };
        let mut n = 0usize;
        let mut ignore_near = true;
        for k in 0..ps.len() - 1 {
            let (s, e) = (ps[k] as usize, ps[k + 1] as usize);
            for i in s..e {
                let j = if i + 1 < e { i + 1 } else { s };
                let (ax, ay, bx, by) = (pxy[2 * i], pxy[2 * i + 1], pxy[2 * j], pxy[2 * j + 1]);
                if (ax < e_min_x && bx < e_min_x) || (ax > e_max_x && bx > e_max_x) || (ay < e_min_y && by < e_min_y) || (ay > e_max_y && by > e_max_y) {
                    continue;
                }
                match pair(x0, y0, dx, dy, clen, ax, ay, bx, by, 0.0, &mut ignore_near) {
                    Err(()) => return 1,
                    Ok(Some(t)) => {
                        if n >= PIECES.len() {
                            return 1;
                        }
                        PIECES[n] = t;
                        n += 1;
                    }
                    Ok(None) => {}
                }
            }
        }
        sort_small(&mut PIECES[..n]);
        let mut t0 = 0.0;
        for a in 0..=n {
            let t1 = if a < n { PIECES[a] } else { 1.0 };
            if t1 > t0 {
                let tm = (t0 + t1) * 0.5;
                if even_odd(x0 + dx * tm, y0 + dy * tm, pxy, ps) {
                    let (ax, ay) = if a == 0 { (x0 - ox, y0 - oy) } else { (x0 + dx * t0 - ox, y0 + dy * t0 - oy) };
                    let (bx, by) = if a == n { (idx.xy[2 * ce1] - ox, idx.xy[2 * ce1 + 1] - oy) } else { (x0 + dx * t1 - ox, y0 + dy * t1 - oy) };
                    acc += ax * by - bx * ay;
                    c_in_p += 1;
                }
            }
            t0 = t1;
        }
    }
    OUT[OUT_AREA_P] = area_p;
    OUT[OUT_INTER] = acc / 2.0;
    OUT[OUT_ERR_LEN] = err_len;
    OUT[OUT_NEAR] = if near { 1.0 } else { 0.0 };
    OUT[OUT_ALL_STARTS_INSIDE] = if all_starts_inside { 1.0 } else { 0.0 };
    OUT[OUT_C_IN_P] = c_in_p as f64;
    OUT[OUT_HOLE_RISK] = if hole_risk { 1.0 } else { 0.0 };
    OUT[OUT_CANDIDATES] = n_cand as f64;
    OUT[OUT_MAX_COORD] = max_coord;
    OUT[OUT_CROSS_ERR] = cross_err;
    OUT[OUT_BOX_CROSS_LEN] = box_cross_len;
    OUT[OUT_CROSSINGS] = crossings as f64;
    0
}

/// Even-odd inside test against index `handle`: 1 inside, 0 outside, -1 on an edge / bad handle.
#[no_mangle]
pub unsafe extern "C" fn index_inside(handle: u32, x: f64, y: f64) -> i32 {
    if handle < 1 || handle as usize > INDEXES.len() {
        return -1;
    }
    match INDEXES[handle as usize - 1].as_mut() {
        Some(idx) => match idx.inside(x, y) {
            Some(true) => 1,
            Some(false) => 0,
            None => -1,
        },
        None => -1,
    }
}
