//! One instance per cone field. Column buffers are allocated once, then owned
//! jointly by the native kernel and JS typed-array views. Sweeps never allocate,
//! grow memory, copy stock, or call JS. Other fields cannot detach these views.
use std::cell::RefCell;

struct Field {
    nx: usize,
    ny: usize,
    ox: f64,
    oy: f64,
    cell: f64,
    top: Vec<f32>,
    bottom: Vec<f32>,
}
thread_local! {
    static FIELD: RefCell<Option<Field>> = const { RefCell::new(None) };
    static RESULT: RefCell<[f64; 2]> = const { RefCell::new([0.0; 2]) };
}

#[no_mangle]
pub extern "C" fn cone_init(nx: usize, ny: usize, ox: f64, oy: f64, cell: f64) -> i32 {
    let Some(n) = nx.checked_mul(ny) else {
        return -1;
    };
    if n == 0
        || n > 32_000_000
        || ![ox, oy, cell].iter().all(|x| x.is_finite())
        || cell <= 0.0
        || !(ox + nx as f64 * cell).is_finite()
        || !(oy + ny as f64 * cell).is_finite()
    {
        return -1;
    }
    FIELD.with(|state| {
        let mut state = state.borrow_mut();
        // Publishing pointers seals the allocation. Never invalidate live views.
        if state.is_some() {
            return -1;
        }
        *state = Some(Field {
            nx,
            ny,
            ox,
            oy,
            cell,
            top: vec![0.0; n],
            bottom: vec![0.0; n],
        });
        0
    })
}
#[no_mangle]
pub extern "C" fn cone_columns(bottom: bool) -> *const f32 {
    FIELD.with(|f| {
        f.borrow().as_ref().map_or(std::ptr::null(), |f| {
            if bottom {
                f.bottom.as_ptr()
            } else {
                f.top.as_ptr()
            }
        })
    })
}
#[no_mangle]
pub extern "C" fn cone_result() -> *const f64 {
    RESULT.with(|r| r.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn cone_sweep(
    x0: f64,
    y0: f64,
    z0: f64,
    x1: f64,
    y1: f64,
    z1: f64,
    r: f64,
    tip: f64,
    tan: f64,
    max_top: f64,
    cut: bool,
) -> i32 {
    // Validate the whole request before mutation. Optional ceiling uses NaN.
    if ![x0, y0, z0, x1, y1, z1, r, tip, tan]
        .iter()
        .all(|x| x.is_finite())
        || r <= 0.0
        || tip < 0.0
        || tip >= r
        || tan <= 0.0
    {
        return -1;
    }
    let (dx, dy, dz) = (x1 - x0, y1 - y0, z1 - z0);
    let length = norm2(dx, dy);
    if ![dx, dy, dz, dx * dx + dy * dy, r * r, tip * tip]
        .iter()
        .all(|x| x.is_finite())
        || (length != 0.0 && !(dz / length * tan).is_finite())
    {
        // Unsupported derived arithmetic retains the JS oracle, before mutation.
        return -2;
    }
    FIELD.with(|f| {
        let mut f = f.borrow_mut();
        let Some(f) = f.as_mut() else { return -1 };
        let out = cone(f, &[x0, y0, z0, x1, y1, z1, r, tip, tan, max_top], cut);
        RESULT.with(|r| *r.borrow_mut() = out);
        0
    })
}

// Named numerical policies. No fast math or fused multiply/add substitution.

/// Finite scaled/compensated norm, in input order (the JS hypot experiment).
/// Scaling avoids finite square overflow and preserves subnormal inputs.
/// Infinity dominates NaN, as in Math.hypot; an all-zero norm is positive zero.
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
    let (mut sum, mut correction) = (0.0, 0.0);
    for value in [x, y] {
        let scaled = value.abs() / maximum;
        let term = scaled * scaled - correction;
        let next = sum + term;
        correction = (next - sum) - term;
        sum = next;
    }
    sum.sqrt() * maximum
}

/// Math.max's signed-zero policy, required at the analytic/cone bottom clamp.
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

fn range(lo: f64, hi: f64, origin: f64, cell: f64, n: usize) -> (i64, i64) {
    (
        ((lo - origin) / cell - 0.5).floor().max(0.0) as i64,
        ((hi - origin) / cell - 0.5).ceil().min((n - 1) as f64) as i64,
    )
}
fn cone(f: &mut Field, m: &[f64], cut: bool) -> [f64; 2] {
    let low = js_min(m[2], m[5]);
    let mut out = [f64::NEG_INFINITY; 2];
    if low >= m[9] {
        out[0] = 0.0;
        out[1] = m[9];
        return out;
    }
    let (full, tip, tan) = (m[6], m[7], m[8]);
    let r = if m[9].is_nan() {
        full
    } else {
        js_min(full, tip + js_max(0.0, m[9] - low) * tan)
    };
    let norm = norm2;
    let (dx, dy, dz) = (m[3] - m[0], m[4] - m[1], m[5] - m[2]);
    let length = norm2(dx, dy);
    let (ux, uy, q) = if length == 0.0 {
        (0.0, 0.0, 0.0)
    } else {
        (dx / length, dy / length, dz / length)
    };
    let (i0, i1) = range(
        js_min(m[0], m[3]) - r,
        js_max(m[0], m[3]) + r,
        f.ox,
        f.cell,
        f.nx,
    );
    let (j0, j1) = range(
        js_min(m[1], m[4]) - r,
        js_max(m[1], m[4]) + r,
        f.oy,
        f.cell,
        f.ny,
    );
    for j in j0..=j1 {
        for i in i0..=i1 {
            let c = j as usize * f.nx + i as usize;
            let top = f.top[c] as f64;
            if top <= f.bottom[c] as f64 || top <= low {
                continue;
            }
            let cx = f.ox + (i as f64 + 0.5) * f.cell;
            let cy = f.oy + (j as f64 + 0.5) * f.cell;
            let (x, y) = (cx - m[0], cy - m[1]);
            let env;
            if length == 0.0 {
                let radius = norm(x, y);
                if radius > r {
                    continue;
                }
                env = low + js_max(0.0, radius - tip) / tan;
            } else if dz == 0.0 {
                let t = js_max(0.0, js_min(length, x * ux + y * uy));
                let radius = norm(x - t * ux, y - t * uy);
                if radius > r {
                    continue;
                }
                env = m[2] + js_max(0.0, radius - tip) / tan;
            } else {
                let s = x * ux + y * uy;
                let h = (x * uy - y * ux).abs();
                if h > r {
                    continue;
                }
                let reach = js_max(0.0, r * r - h * h).sqrt();
                let lo = js_max(0.0, s - reach);
                let hi = js_min(length, s + reach);
                if lo > hi {
                    continue;
                }
                let at = |t: f64| m[2] + q * t + js_max(0.0, norm(t - s, h) - tip) / tan;
                let mut value = js_min(at(lo), at(hi));
                let slope = q * tan;
                if slope.abs() < 1.0 {
                    let t = s - slope * h / (1.0 - slope * slope).sqrt();
                    if t >= lo && t <= hi {
                        value = js_min(value, at(t));
                    }
                }
                if h <= tip {
                    let half = js_max(0.0, tip * tip - h * h).sqrt();
                    for t in [s - half, s + half] {
                        if t >= lo && t <= hi {
                            value = js_min(value, at(t));
                        }
                    }
                }
                env = value;
            }
            if top - env > out[0] {
                out[0] = top - env;
                out[1] = top;
            }
            if cut {
                if env < top {
                    f.top[c] = js_max(f.bottom[c] as f64, env) as f32;
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finite_norm_edges() {
        assert_eq!(norm2(-0.0, 0.0).to_bits(), 0);
        assert_eq!(norm2(3.0, 4.0), 5.0);
        assert!(norm2(1e308, 1e308).is_finite());
        assert!(norm2(f64::INFINITY, f64::NAN).is_infinite());
        assert_eq!(norm2(f64::from_bits(1), 0.0).to_bits(), 1);
        assert_eq!(js_max(-0.0, 0.0).to_bits(), 0);
        assert_eq!(js_min(-0.0, 0.0).to_bits(), (-0.0f64).to_bits());
    }

    #[test]
    fn sealed_storage_and_failed_requests() {
        assert_eq!(cone_init(0, 1, 0.0, 0.0, 1.0), -1);
        assert_eq!(cone_init(4, 4, -2.0, -2.0, 1.0), 0);
        let top = cone_columns(false);
        assert_eq!(cone_init(100, 100, 0.0, 0.0, 1.0), -1);
        assert_eq!(top, cone_columns(false));
        FIELD.with(|f| {
            let mut f = f.borrow_mut();
            let f = f.as_mut().unwrap();
            f.top.fill(3.0);
            f.bottom.fill(-3.0);
        });
        assert_eq!(
            cone_sweep(
                0.0,
                0.0,
                -1.0,
                0.0,
                0.0,
                -1.0,
                3.0,
                0.2,
                1.0,
                f64::NAN,
                false
            ),
            0
        );
        FIELD.with(|f| assert!(f.borrow().as_ref().unwrap().top.iter().all(|&x| x == 3.0)));
        assert_eq!(
            cone_sweep(
                0.0,
                0.0,
                -1.0,
                0.0,
                0.0,
                -1.0,
                3.0,
                0.2,
                1.0,
                f64::NAN,
                true
            ),
            0
        );
        let after = FIELD.with(|f| f.borrow().as_ref().unwrap().top.clone());
        assert!(after.iter().any(|&x| x < 3.0));
        assert_eq!(
            cone_sweep(
                f64::NAN,
                0.0,
                -1.0,
                0.0,
                0.0,
                -1.0,
                3.0,
                0.2,
                1.0,
                f64::NAN,
                true
            ),
            -1
        );
        FIELD.with(|f| assert_eq!(f.borrow().as_ref().unwrap().top, after));
    }
}
