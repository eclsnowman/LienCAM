/// Edge-inclusive nonzero winding, shared by surface-contour consumers.
/// Rings retain their supplied orientation; offsets count XY scalar values.
pub fn in_region(x: f64, y: f64, rings: &[f64], offsets: &[u32]) -> bool {
    let mut winding = 0;
    for span in offsets.windows(2) {
        let ring = &rings[span[0] as usize..span[1] as usize];
        let count = ring.len() / 2;
        for i in 0..count {
            let j = (i + count - 1) % count;
            let (ax, ay, bx, by) = (ring[2*j], ring[2*j+1], ring[2*i], ring[2*i+1]);
            let cross = (bx-ax)*(y-ay) - (x-ax)*(by-ay);
            if cross.abs() <= 1e-9 && x >= ax.min(bx)-1e-9 && x <= ax.max(bx)+1e-9
                && y >= ay.min(by)-1e-9 && y <= ay.max(by)+1e-9 { return true; }
            if ay <= y { if by > y && cross > 0.0 { winding += 1; } }
            else if by <= y && cross < 0.0 { winding -= 1; }
        }
    }
    winding != 0
}

/// ECMAScript Math.hypot: scaled sum with ordered compensation.
/// Do not replace with a library hypot or reassociate the additions.
pub fn norm3(x: f64, y: f64, z: f64) -> f64 {
    let values = [x.abs(), y.abs(), z.abs()];
    if values.iter().any(|v| v.is_infinite()) { return f64::INFINITY; }
    if values.iter().any(|v| v.is_nan()) { return f64::NAN; }
    let max = values[0].max(values[1]).max(values[2]);
    if max == 0.0 { return 0.0; }
    let (mut sum, mut correction) = (0.0, 0.0);
    for v in values {
        let scaled = v / max;
        let term = scaled * scaled - correction;
        let next = sum + term;
        correction = (next - sum) - term;
        sum = next;
    }
    sum.sqrt() * max
}

/// The two-input Math.hypot policy. Keep the input order and scaled sum.
pub fn norm2(x: f64, y: f64) -> f64 {
    if x.is_infinite() || y.is_infinite() {
        return f64::INFINITY;
    }
    if x.is_nan() || y.is_nan() {
        return f64::NAN;
    }
    let maximum = x.abs().max(y.abs());
    if maximum == 0.0 {
        return 0.0;
    }
    let a = x.abs() / maximum;
    let b = y.abs() / maximum;
    (a * a + b * b).sqrt() * maximum
}

pub fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_positive() || b.is_sign_positive() {
            0.0
        } else {
            -0.0
        }
    } else {
        a.max(b)
    }
}
pub fn js_min(a: f64, b: f64) -> f64 {
    -js_max(-a, -b)
}

/// Zero policy: 0 exact zero (conditional clamp), 1 <= 1e-12, 2 < 1e-12.
/// Returns foot XY and squared distance. The unclamped mode is a line query.
pub fn project_segment(
    a: [f64; 2],
    b: [f64; 2],
    p: [f64; 2],
    policy: u32,
    clamp: bool,
) -> [f64; 3] {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let length_sq = dx * dx + dy * dy;
    let point = match policy {
        1 => length_sq <= 1e-12,
        2 => length_sq < 1e-12,
        _ => length_sq == 0.0,
    };
    let mut t = if point {
        0.0
    } else {
        ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length_sq
    };
    if clamp {
        t = if policy == 0 {
            if t < 0.0 {
                0.0
            } else if t > 1.0 {
                1.0
            } else {
                t
            }
        } else {
            js_max(0.0, js_min(1.0, t))
        };
    }
    let foot = if policy == 0 && point {
        a
    } else {
        [a[0] + t * dx, a[1] + t * dy]
    };
    let (ex, ey) = (p[0] - foot[0], p[1] - foot[1]);
    [foot[0], foot[1], ex * ex + ey * ey]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exceptional_norms() {
        assert_eq!(norm3(f64::NAN, f64::INFINITY, 0.0), f64::INFINITY);
        assert!(norm3(f64::NAN, 1.0, 0.0).is_nan());
        assert_eq!(norm3(-0.0, 0.0, 0.0).to_bits(), 0);
        assert_eq!(norm3(3.0, 4.0, 0.0), 5.0);
    }
}
