//! Batched drop-cutter traversal. Buffer order and arithmetic follow bvhKernel.ts.
//! No fast-math or fused multiply-add is used: this is a speed-only port.
mod contact;

use std::cell::RefCell;

struct Mesh {
    verts: Vec<f64>,
    gates: Vec<f64>,
    zmax: Vec<f64>,
    meta: Vec<f64>,
    starts: Vec<u32>,
    entries: Vec<u32>,
}

#[derive(Default)]
struct State {
    floats: [Vec<f64>; 5],
    ints: [Vec<u32>; 2],
    meshes: Vec<Option<Mesh>>,
    out: Vec<f64>,
}

thread_local! { static STATE: RefCell<State> = RefCell::new(State::default()); }

/// Returned pointers stay valid until another staging/batch call grows memory.
#[no_mangle]
pub extern "C" fn stage_f64(kind: u32, n: u32) -> *mut f64 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        let v = &mut s.floats[kind as usize];
        v.resize(n as usize, 0.0);
        v.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn stage_u32(kind: u32, n: u32) -> *mut u32 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        let v = &mut s.ints[kind as usize];
        v.resize(n as usize, 0);
        v.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn mesh_build() -> u32 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        let mesh = Mesh {
            verts: std::mem::take(&mut s.floats[0]),
            gates: std::mem::take(&mut s.floats[1]),
            zmax: std::mem::take(&mut s.floats[2]),
            meta: std::mem::take(&mut s.floats[4]),
            starts: std::mem::take(&mut s.ints[0]),
            entries: std::mem::take(&mut s.ints[1]),
        };
        if let Some(i) = s.meshes.iter().position(Option::is_none) {
            s.meshes[i] = Some(mesh);
            i as u32 + 1
        } else {
            s.meshes.push(Some(mesh));
            s.meshes.len() as u32
        }
    })
}

#[no_mangle]
pub extern "C" fn mesh_free(handle: u32) {
    STATE.with(|s| {
        if let Some(slot) = s
            .borrow_mut()
            .meshes
            .get_mut(handle.wrapping_sub(1) as usize)
        {
            *slot = None;
        }
    });
}

/// Live native mesh allocations, for explicit-release lifecycle diagnostics.
#[no_mangle]
pub extern "C" fn mesh_count() -> u32 {
    STATE.with(|s| {
        s.borrow()
            .meshes
            .iter()
            .filter(|mesh| mesh.is_some())
            .count() as u32
    })
}

struct Query<'a> {
    mesh: &'a Mesh,
    kind: u32,
    radius: f64,
    corner: f64,
    r2: f64,
    flat: f64,
    flat2: f64,
    candidates: Vec<(usize, f64, f64)>,
}

impl<'a> Query<'a> {
    fn new(mesh: &'a Mesh, kind: u32, radius: f64, corner: f64) -> Self {
        let flat = if radius - corner > 0.0 {
            radius - corner
        } else {
            0.0
        };
        Self {
            mesh,
            kind,
            radius,
            corner,
            r2: radius * radius,
            flat,
            flat2: flat * flat,
            candidates: Vec::new(),
        }
    }

    #[inline]
    fn bull_slack(&self, d2: f64) -> f64 {
        if d2 <= self.flat2 {
            return 0.0;
        }
        let u = d2.sqrt() - self.flat;
        let w2 = self.corner * self.corner - u * u;
        (if w2 > 0.0 { w2.sqrt() } else { 0.0 }) - self.corner
    }

    fn walk_contact(&self, ci: usize, x: f64, y: f64, mut best: f64, slack: f64) -> f64 {
        let mut threshold = best - slack;
        for k in self.mesh.starts[ci] as usize..self.mesh.starts[ci + 1] as usize {
            let g = &self.mesh.gates[k * 5..k * 5 + 5];
            let top = g[0];
            if top <= threshold {
                break;
            }
            let dx = if x < g[1] {
                g[1] - x
            } else if x > g[2] {
                x - g[2]
            } else {
                0.0
            };
            let dy = if y < g[3] {
                g[3] - y
            } else if y > g[4] {
                y - g[4]
            } else {
                0.0
            };
            let d2 = dx * dx + dy * dy;
            if d2 > self.r2 {
                continue;
            }
            if self.kind == 1 {
                let rhs = best + self.radius - top;
                if rhs >= 0.0 && self.r2 - d2 <= rhs * rhs {
                    continue;
                }
            } else if self.kind == 2 && top + self.bull_slack(d2) <= best {
                continue;
            }
            let vbase = self.mesh.entries[k] as usize * 9;
            let z = contact::contact(
                self.kind,
                self.radius,
                self.corner,
                x,
                y,
                &self.mesh.verts[vbase..vbase + 9],
            );
            if z > best {
                best = z;
                threshold = best - slack;
            }
        }
        best
    }

    /// Surface and cutter retain independent best values and break thresholds.
    /// Only the single zero-radius probe cell needs the second calculation.
    fn walk(
        &self,
        ci: usize,
        x: f64,
        y: f64,
        mut best: f64,
        slack: f64,
        surface: &mut f64,
        probe: bool,
        cutter: bool,
    ) -> f64 {
        if !probe {
            return self.walk_contact(ci, x, y, best, slack);
        }
        let mut threshold = best - slack;
        let mut cutter_active = cutter;
        let mut surface_active = probe;
        for k in self.mesh.starts[ci] as usize..self.mesh.starts[ci + 1] as usize {
            let g = &self.mesh.gates[k * 5..k * 5 + 5];
            let top = g[0];
            if top <= threshold {
                cutter_active = false;
            }
            if top <= *surface {
                surface_active = false;
            }
            if !cutter_active && !surface_active {
                break;
            }
            let dx = if x < g[1] {
                g[1] - x
            } else if x > g[2] {
                x - g[2]
            } else {
                0.0
            };
            let dy = if y < g[3] {
                g[3] - y
            } else if y > g[4] {
                y - g[4]
            } else {
                0.0
            };
            let d2 = dx * dx + dy * dy;
            let mut main = cutter_active && d2 <= self.r2;
            if main && self.kind == 1 {
                let rhs = best + self.radius - top;
                if rhs >= 0.0 && self.r2 - d2 <= rhs * rhs {
                    main = false;
                }
            } else if main && self.kind == 2 && top + self.bull_slack(d2) <= best {
                main = false;
            }
            let point = surface_active && d2 <= 0.0;
            if !main && !point {
                continue;
            }
            let vbase = self.mesh.entries[k] as usize * 9;
            let v = &self.mesh.verts[vbase..vbase + 9];
            if main {
                let z = contact::contact(self.kind, self.radius, self.corner, x, y, v);
                if z > best {
                    best = z;
                    threshold = best - slack;
                }
            }
            if point {
                let z = contact::contact(0, 0.0, 0.0, x, y, v);
                if z > *surface {
                    *surface = z;
                }
            }
        }
        best
    }

    fn run(&mut self, x: f64, y: f64, seed: f64, with_surface: bool) -> (f64, f64) {
        let m = &self.mesh.meta;
        let (gx0, gy0, gx1, gy1, csx, csy) = (m[0], m[1], m[2], m[3], m[4], m[5]);
        let (nx, ny) = (m[6] as usize, m[7] as usize);
        let r = self.radius;
        let mut best = seed;
        let mut surface = seed;
        // JS NaN floor bounds make the candidate loops empty.
        if x.is_nan() || y.is_nan() {
            return (best, surface);
        }
        if x + r < gx0 || x - r > gx1 || y + r < gy0 || y - r > gy1 {
            return (best, surface);
        }
        let clampx = |f: f64| -> usize {
            if f < 0.0 {
                0
            } else if f >= nx as f64 {
                nx - 1
            } else {
                f as usize
            }
        };
        let clampy = |f: f64| -> usize {
            if f < 0.0 {
                0
            } else if f >= ny as f64 {
                ny - 1
            } else {
                f as usize
            }
        };
        let ix0 = clampx(((x - r - gx0) / csx).floor());
        let ix1 = clampx(((x + r - gx0) / csx).floor());
        let iy0 = clampy(((y - r - gy0) / csy).floor());
        let iy1 = clampy(((y + r - gy0) / csy).floor());
        let surface_ci = if with_surface && !(x < gx0 || x > gx1 || y < gy0 || y > gy1) {
            let jx = clampx(((x - gx0) / csx).floor());
            let jy = clampy(((y - gy0) / csy).floor());
            // The zero-radius TS query also applies the cell rectangle gate.
            let cx = gx0 + jx as f64 * csx;
            let cy = gy0 + jy as f64 * csy;
            let near_y = if y < cy {
                cy
            } else if y > cy + csy {
                cy + csy
            } else {
                y
            };
            let dy = y - near_y;
            let near_x = if x < cx {
                cx
            } else if x > cx + csx {
                cx + csx
            } else {
                x
            };
            let dx = x - near_x;
            if dy * dy <= 0.0 && dx * dx + dy * dy <= 0.0 {
                Some(jy * nx + jx)
            } else {
                None
            }
        } else {
            None
        };
        let mut surface_done = false;
        self.candidates.clear();
        for jy in iy0..=iy1 {
            let cy = gy0 + jy as f64 * csy;
            let near_y = if y < cy {
                cy
            } else if y > cy + csy {
                cy + csy
            } else {
                y
            };
            let dy = y - near_y;
            let dy2 = dy * dy;
            if dy2 > self.r2 {
                continue;
            }
            let row = jy * nx;
            for jx in ix0..=ix1 {
                let ci = row + jx;
                let top = self.mesh.zmax[ci];
                if top <= best {
                    continue;
                }
                let cx = gx0 + jx as f64 * csx;
                let near_x = if x < cx {
                    cx
                } else if x > cx + csx {
                    cx + csx
                } else {
                    x
                };
                let dx = x - near_x;
                let d2 = dx * dx + dy2;
                if d2 > self.r2 {
                    continue;
                }
                let slack = if self.kind == 1 {
                    (self.r2 - d2).sqrt() - r
                } else if self.kind == 2 {
                    self.bull_slack(d2)
                } else {
                    0.0
                };
                let bound = top + slack;
                if bound <= best {
                    continue;
                }
                self.candidates.push((ci, slack, bound));
            }
        }
        loop {
            let mut bi = None;
            let mut bb = best;
            for (i, c) in self.candidates.iter().enumerate() {
                if c.2 > bb {
                    bb = c.2;
                    bi = Some(i);
                }
            }
            let Some(i) = bi else {
                break;
            };
            let (ci, slack, _) = self.candidates[i];
            self.candidates[i].2 = f64::NEG_INFINITY;
            let probe = surface_ci == Some(ci);
            best = self.walk(ci, x, y, best, slack, &mut surface, probe, true);
            if probe {
                surface_done = true;
            }
        }
        if !surface_done {
            if let Some(ci) = surface_ci {
                if self.mesh.zmax[ci] > surface {
                    self.walk(ci, x, y, best, 0.0, &mut surface, true, false);
                }
            }
        }
        (best, surface)
    }
}

/// XY is staged once per batch. Output: n contact values, then n surface values.
#[no_mangle]
pub extern "C" fn batch(
    handle: u32,
    kind: u32,
    radius: f64,
    corner: f64,
    seed: f64,
    n: u32,
    surface_flag: u32,
) -> *const f64 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        let State {
            floats,
            meshes,
            out,
            ..
        } = &mut *s;
        let mesh = meshes[handle as usize - 1]
            .as_ref()
            .expect("released drop-cutter mesh");
        let n = n as usize;
        let with_surface = surface_flag != 0;
        out.resize(n * if with_surface { 2 } else { 1 }, seed);
        let mut q = Query::new(mesh, kind, radius, corner);
        for i in 0..n {
            let (z, surface) = q.run(floats[3][2 * i], floats[3][2 * i + 1], seed, with_surface);
            out[i] = z;
            if with_surface {
                out[n + i] = surface;
            }
        }
        out.as_ptr()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn plane() -> Mesh {
        Mesh {
            verts: vec![0.0, 0.0, 4.0, 10.0, 0.0, 4.0, 0.0, 10.0, 4.0],
            gates: vec![4.0, 0.0, 10.0, 0.0, 10.0],
            zmax: vec![4.0],
            meta: vec![0.0, 0.0, 10.0, 10.0, 10.0, 10.0, 1.0, 1.0],
            starts: vec![0, 1],
            entries: vec![0],
        }
    }
    #[test]
    fn batched_traversal_plane_miss_and_seed() {
        let mesh = plane();
        for kind in 0..=2 {
            let mut q = Query::new(&mesh, kind, 1.0, 0.25);
            assert_eq!(q.run(2.0, 2.0, -10.0, true), (4.0, 4.0));
            assert_eq!(q.run(20.0, 20.0, -10.0, true), (-10.0, -10.0));
            assert_eq!(q.run(2.0, 2.0, 8.0, true), (8.0, 8.0));
        }
    }
    #[test]
    fn fused_surface_can_miss_when_radius_reaches_triangle() {
        let mesh = plane();
        let mut q = Query::new(&mesh, 0, 1.0, 0.0);
        assert_eq!(q.run(-0.5, 2.0, -10.0, true), (4.0, -10.0));
    }

    #[test]
    fn fused_surface_survives_cutter_pruning_its_cell() {
        let mesh = Mesh {
            verts: vec![
                0.0, 0.0, 4.0, 1.0, 0.0, 4.0, 0.0, 1.0, 4.0, 1.0, 0.0, 8.0, 2.0, 0.0, 8.0, 1.0,
                1.0, 8.0,
            ],
            gates: vec![4.0, 0.0, 1.0, 0.0, 1.0, 8.0, 1.0, 2.0, 0.0, 1.0],
            zmax: vec![4.0, 8.0],
            meta: vec![0.0, 0.0, 2.0, 1.0, 1.0, 1.0, 2.0, 1.0],
            starts: vec![0, 1, 2],
            entries: vec![0, 1],
        };
        let mut q = Query::new(&mesh, 0, 1.0, 0.0);
        assert_eq!(q.run(0.75, 0.1, -10.0, true), (8.0, 4.0));
    }
}
