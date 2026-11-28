//! Float64 port of dropCutter.ts and dropCutterBull.ts.
//! Keep expression order aligned with TypeScript. Never enable fast-math or FMA.

const EPS_XY_LEN2: f64 = 1e-18;
const EPS_VERTICAL_NZ: f64 = 1e-9;
/// J1: a ball contact on the ball's equator (r2 - d2 within this share of r2)
/// is a graze, not a contact. Kept equal to BALL_GRAZE_R2 in dropCutter.ts.
const BALL_GRAZE_R2: f64 = 1e-9;

#[inline]
fn point_in_triangle(px: f64, py: f64, a: &[f64], b: &[f64], c: &[f64]) -> bool {
    let d1 = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    let d2 = (c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0]);
    let d3 = (a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0]);
    let has_neg = d1 < 0.0 || d2 < 0.0 || d3 < 0.0;
    let has_pos = d1 > 0.0 || d2 > 0.0 || d3 > 0.0;
    !(has_neg && has_pos)
}

#[inline]
fn bull_lift(d: f64, flat_r: f64, corner: f64) -> f64 {
    let u = d - flat_r;
    if u <= 0.0 { return 0.0; }
    let w2 = corner * corner - u * u;
    (if w2 > 0.0 { w2.sqrt() } else { 0.0 }) - corner
}

/// Core contact, with footprint culling owned by the batch traversal.
/// Kinds: 0 flat, 1 ball, 2 bull. Vertices are ax,ay,az,bx,by,bz,cx,cy,cz.
#[inline]
pub fn contact(kind: u32, radius: f64, corner_radius: f64, x: f64, y: f64, v: &[f64]) -> f64 {
    let a = &v[0..3];
    let b = &v[3..6];
    let c = &v[6..9];
    let r2 = radius * radius;
    let flat_r = if radius - corner_radius > 0.0 { radius - corner_radius } else { 0.0 };
    let mut best = f64::NEG_INFINITY;
    for p in [a, b, c] {
        let dx = p[0] - x;
        let dy = p[1] - y;
        let d2 = dx * dx + dy * dy;
        // J1: a ball vertex at the equator is a graze, not a contact.
        if if kind == 1 { d2 < r2 * (1.0 - BALL_GRAZE_R2) } else { d2 <= r2 } {
            let z = match kind {
                0 => p[2],
                1 => p[2] + (r2 - d2).sqrt() - radius,
                _ => p[2] + bull_lift(d2.sqrt(), flat_r, corner_radius),
            };
            if z > best { best = z; }
        }
    }
    let mut nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let mut ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let mut nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if nz < 0.0 { nx = -nx; ny = -ny; nz = -nz; }
    let nlen = (nx * nx + ny * ny + nz * nz).sqrt();
    if nz > nlen * EPS_VERTICAL_NZ && nlen > 0.0 {
        nx /= nlen;
        ny /= nlen;
        nz /= nlen;
        if kind == 1 {
            let z_center = a[2] + (radius - nx * (x - a[0]) - ny * (y - a[1])) / nz;
            let ccx = x - radius * nx;
            let ccy = y - radius * ny;
            if point_in_triangle(ccx, ccy, a, b, c) {
                let z = z_center - radius;
                if z > best { best = z; }
            }
        } else {
            let nh = (nx * nx + ny * ny).sqrt();
            let rim = if kind == 0 { radius } else { flat_r };
            let (px, py) = if nh < EPS_VERTICAL_NZ {
                (x, y)
            } else {
                (x - (rim * nx) / nh, y - (rim * ny) / nh)
            };
            let (ccx, ccy) = if kind == 0 { (px, py) } else {
                (px - corner_radius * nx, py - corner_radius * ny)
            };
            if point_in_triangle(ccx, ccy, a, b, c) {
                let mut z = a[2] + (nx * (a[0] - px) + ny * (a[1] - py)) / nz;
                if kind != 0 { z = z + corner_radius / nz - corner_radius; }
                if z > best { best = z; }
            }
        }
    }
    for (p, q) in [(a, b), (b, c), (c, a)] {
        best = match kind {
            0 => flat_edge(best, r2, x, y, p, q),
            1 => ball_edge(best, radius, r2, x, y, p, q),
            _ => bull_edge(best, radius, r2, flat_r, corner_radius, x, y, p, q),
        };
    }
    best
}

#[inline]
fn flat_edge(best: f64, r2: f64, x: f64, y: f64, p: &[f64], q: &[f64]) -> f64 {
    let ex = q[0] - p[0];
    let ey = q[1] - p[1];
    let ez = q[2] - p[2];
    let wx = p[0] - x;
    let wy = p[1] - y;
    let e2 = ex * ex + ey * ey;
    let w2 = wx * wx + wy * wy;
    if e2 < EPS_XY_LEN2 {
        if w2 <= r2 {
            let z = if p[2] > q[2] { p[2] } else { q[2] };
            if z > best { return z; }
        }
        return best;
    }
    let g = wx * ex + wy * ey;
    let disc = g * g - e2 * (w2 - r2);
    if disc < 0.0 { return best; }
    let sq = disc.sqrt();
    let s0 = 0.0_f64.max((-g - sq) / e2);
    let s1 = 1.0_f64.min((-g + sq) / e2);
    if s0 > s1 { return best; }
    let z = p[2] + ez * (if ez >= 0.0 { s1 } else { s0 });
    if z > best { z } else { best }
}

#[inline]
fn ball_edge(mut best: f64, radius: f64, r2: f64, x: f64, y: f64, p: &[f64], q: &[f64]) -> f64 {
    let ex = q[0] - p[0];
    let ey = q[1] - p[1];
    let dz = q[2] - p[2];
    let e2 = ex * ex + ey * ey;
    if e2 < EPS_XY_LEN2 { return best; }
    let wx = p[0] - x;
    let wy = p[1] - y;
    let w2 = wx * wx + wy * wy;
    let g = wx * ex + wy * ey;
    let k = e2 + dz * dz;
    let a = e2 * k;
    let b = 2.0 * g * k;
    let c = g * g + dz * dz * (w2 - r2);
    let mut disc = b * b - 4.0 * a * c;
    if disc < 0.0 {
        if disc < -1e-9 * (b * b + (4.0 * a * c).abs() + 1.0) { return best; }
        disc = 0.0;
    }
    let sq = disc.sqrt();
    let inv2a = 1.0 / (2.0 * a);
    best = ball_edge_root(best, radius, r2, (-b - sq) * inv2a, p[2], dz, e2, g, w2);
    ball_edge_root(best, radius, r2, (-b + sq) * inv2a, p[2], dz, e2, g, w2)
}

#[inline]
fn ball_edge_root(best: f64, radius: f64, r2: f64, s: f64, pz: f64, dz: f64, e2: f64, g: f64, w2: f64) -> f64 {
    if !(s >= 0.0 && s <= 1.0) { return best; }
    if dz * (g + e2 * s) < 0.0 { return best; }
    let rad2 = r2 - (w2 + 2.0 * g * s + e2 * s * s);
    if rad2 <= r2 * BALL_GRAZE_R2 { return best; } // J1: an equator graze is no contact
    let z = pz + s * dz + rad2.sqrt() - radius;
    if z > best { z } else { best }
}

#[inline]
fn bull_edge(best: f64, radius: f64, r2: f64, flat_r: f64, corner: f64, x: f64, y: f64, p: &[f64], q: &[f64]) -> f64 {
    let ex = q[0] - p[0];
    let ey = q[1] - p[1];
    let e2 = ex * ex + ey * ey;
    if e2 < EPS_XY_LEN2 { return best; }
    let elen = e2.sqrt();
    let tx = ex / elen;
    let ty = ey / elen;
    let m = (q[2] - p[2]) / elen;
    let wx = p[0] - x;
    let wy = p[1] - y;
    let cross = wx * ty - wy * tx;
    let p2 = cross * cross;
    if p2 > r2 { return best; }
    let half_chord = (r2 - p2).sqrt();
    let sp = wx * tx + wy * ty;
    let lo = if sp > -half_chord { sp } else { -half_chord };
    let hi = if sp + elen < half_chord { sp + elen } else { half_chord };
    if lo > hi { return best; }
    let mut s_star = 0.0;
    if m != 0.0 {
        let am = if m < 0.0 { -m } else { m };
        let mut tau;
        if !(corner > 0.0) {
            tau = half_chord;
        } else {
            let fr2 = flat_r * flat_r;
            let mut a = if fr2 > p2 { (fr2 - p2).sqrt() } else { 0.0 };
            let mut b = half_chord;
            let d0 = flat_r + (corner * am) / (1.0 + am * am).sqrt();
            tau = if d0 * d0 > p2 { (d0 * d0 - p2).sqrt() } else { a };
            if !(tau > a && tau < b) { tau = 0.5 * (a + b); }
            for _ in 0..100 {
                if !(b > a) { break; }
                let d = (p2 + tau * tau).sqrt();
                let mut u = d - flat_r;
                if u < 0.0 { u = 0.0; }
                let w2 = corner * corner - u * u;
                if !(w2 > 0.0) { b = tau; tau = 0.5 * (a + b); continue; }
                let w = w2.sqrt();
                let ratio = if d > 0.0 { tau / d } else { 0.0 };
                let f1 = am - (u / w) * ratio;
                if f1 > 0.0 { a = tau; }
                else if f1 < 0.0 { b = tau; }
                else { break; }
                let f2 = -((corner * corner) / (w2 * w)) * ratio * ratio
                    - (if d > 0.0 { (u / w) * (p2 / (d * d * d)) } else { 0.0 });
                let mut next = if f2 < 0.0 { tau - f1 / f2 } else { f64::NAN };
                if !(next > a && next < b) { next = 0.5 * (a + b); }
                let step = next - tau;
                tau = next;
                if (if step < 0.0 { -step } else { step }) <= 1e-15 * (1.0 + radius) { break; }
            }
        }
        s_star = if m < 0.0 { -tau } else { tau };
    }
    let s = if s_star < lo { lo } else if s_star > hi { hi } else { s_star };
    let d = (p2 + s * s).sqrt();
    let z = p[2] + m * (s - sp) + bull_lift(d, flat_r, corner);
    if z > best { z } else { best }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn horizontal_facet_supports_all_cutters() {
        let v = [-20.0, -20.0, 7.0, 20.0, -20.0, 7.0, 0.0, 20.0, 7.0];
        for kind in 0..3 { assert_eq!(contact(kind, 2.0, 0.5, 0.0, 0.0, &v), 7.0); }
    }

    #[test]
    fn separated_triangle_has_no_contact() {
        let v = [10.0, 10.0, 2.0, 11.0, 10.0, 3.0, 10.0, 11.0, 4.0];
        for kind in 0..3 { assert_eq!(contact(kind, 1.0, 0.25, 0.0, 0.0, &v), f64::NEG_INFINITY); }
    }

    #[test]
    fn vertical_edge_top_vertex_wins() {
        let v = [0.0, 0.0, 2.0, 0.0, 0.0, 8.0, 0.0, 0.0, 3.0];
        for kind in 0..3 { assert_eq!(contact(kind, 2.0, 0.5, 0.0, 0.0, &v), 8.0); }
    }

    #[test]
    fn sloping_facet_matches_analytic_contact() {
        let v = [-20.0, -20.0, -20.0, 20.0, -20.0, 20.0, 0.0, 20.0, 0.0];
        assert!((contact(0, 2.0, 0.5, 0.0, 0.0, &v) - 2.0).abs() < 1e-14);
        assert!((contact(1, 2.0, 0.5, 0.0, 0.0, &v) - (2.0 * 2.0_f64.sqrt() - 2.0)).abs() < 1e-14);
        assert!((contact(2, 2.0, 0.5, 0.0, 0.0, &v) - (1.5 + 0.5 * 2.0_f64.sqrt() - 0.5)).abs() < 1e-14);
    }
}
