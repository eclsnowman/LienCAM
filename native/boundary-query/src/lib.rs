//! Immutable edge revisions; queries publish owned flat result batches.
//! No fast math: caller policies deliberately retain distinct arithmetic.
use geometry_core::{norm2, project_segment};
use std::cell::RefCell;
use std::collections::HashMap;

#[derive(Clone, Copy)]
struct Box2 {
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
}
impl Box2 {
    fn empty() -> Self {
        Self {
            min_x: f64::INFINITY,
            min_y: f64::INFINITY,
            max_x: f64::NEG_INFINITY,
            max_y: f64::NEG_INFINITY,
        }
    }
    fn include(&mut self, x: f64, y: f64) {
        self.min_x = self.min_x.min(x);
        self.min_y = self.min_y.min(y);
        self.max_x = self.max_x.max(x);
        self.max_y = self.max_y.max(y);
    }
    fn distance_sq(&self, x: f64, y: f64) -> f64 {
        let dx = (self.min_x - x).max(0.0).max(x - self.max_x);
        let dy = (self.min_y - y).max(0.0).max(y - self.max_y);
        dx * dx + dy * dy
    }
}
struct Node {
    bounds: Box2,
    start: usize,
    end: usize,
    children: Option<(usize, usize)>,
}
struct Boundary {
    xy: Vec<f64>,
    order: Vec<usize>,
    nodes: Vec<Node>,
}
impl Boundary {
    fn edge(&self, g: usize) -> (f64, f64, f64, f64) {
        let j = (g + 1) % (self.xy.len() / 2);
        (
            self.xy[2 * g],
            self.xy[2 * g + 1],
            self.xy[2 * j],
            self.xy[2 * j + 1],
        )
    }
    fn build(xy: Vec<f64>) -> Self {
        let n = xy.len() / 2;
        let mut b = Self {
            xy,
            order: (0..n).collect(),
            nodes: Vec::new(),
        };
        if n >= 64 && b.xy.iter().all(|v| v.is_finite()) {
            b.node(0, n);
        }
        b
    }
    fn node(&mut self, start: usize, end: usize) -> usize {
        let mut bounds = Box2::empty();
        for &g in &self.order[start..end] {
            let (ax, ay, bx, by) = self.edge(g);
            bounds.include(ax, ay);
            bounds.include(bx, by);
        }
        let index = self.nodes.len();
        self.nodes.push(Node {
            bounds,
            start,
            end,
            children: None,
        });
        if end - start > 8 {
            let axis = if bounds.max_x - bounds.min_x >= bounds.max_y - bounds.min_y {
                0
            } else {
                1
            };
            let xy = &self.xy;
            let n = xy.len() / 2;
            self.order[start..end].sort_by(|&a, &b| {
                let ca = xy[2 * a + axis] / 2.0 + xy[2 * ((a + 1) % n) + axis] / 2.0;
                let cb = xy[2 * b + axis] / 2.0 + xy[2 * ((b + 1) % n) + axis] / 2.0;
                ca.total_cmp(&cb).then(a.cmp(&b))
            });
            let mid = (start + end) / 2;
            let a = self.node(start, mid);
            let b = self.node(mid, end);
            self.nodes[index].children = Some((a, b));
        }
        index
    }
    fn projection(&self, g: usize, x: f64, y: f64, policy: u32) -> Hit {
        let (ax, ay, bx, by) = self.edge(g);
        let [fx, fy, sq] = project_segment([ax, ay], [bx, by], [x, y], policy, true);
        let ex = x - fx;
        let ey = y - fy;
        Hit {
            metric: if policy == 1 { norm2(ex, ey) } else { sq },
            x: fx,
            y: fy,
            sq,
            g,
        }
    }
    fn search(&self, x: f64, y: f64, policy: u32, best: &mut Hit, skip_points: bool) {
        let n = self.xy.len() / 2;
        let measure = |g: usize, best: &mut Hit| {
            let (ax, ay, bx, by) = self.edge(g);
            if skip_points && norm2(bx - ax, by - ay) <= 1e-9 {
                return;
            }
            let h = self.projection(g, x, y, policy);
            let rank = |g: usize| if policy == 0 { (g + 1) % n } else { g };
            if h.metric < best.metric
                || (best.g != usize::MAX && h.metric == best.metric && rank(g) < rank(best.g))
            {
                *best = h;
            }
        };
        if n < 64 || self.nodes.is_empty() {
            for g in 0..n {
                measure(g, best);
            }
        } else {
            let mut stack = vec![0];
            while let Some(i) = stack.pop() {
                let node = &self.nodes[i];
                let limit = if policy == 1 {
                    best.metric * best.metric
                } else {
                    best.metric
                };
                if node.bounds.distance_sq(x, y) > limit * (1.0 + 1e-9) + 1e-12 {
                    continue;
                }
                if let Some((a, b)) = node.children {
                    if self.nodes[a].bounds.distance_sq(x, y)
                        < self.nodes[b].bounds.distance_sq(x, y)
                    {
                        stack.push(b);
                        stack.push(a);
                    } else {
                        stack.push(a);
                        stack.push(b);
                    }
                } else {
                    for &g in &self.order[node.start..node.end] {
                        measure(g, best);
                    }
                }
            }
        }
    }
    fn candidates(&self, x: f64, y: f64, limit: f64, li: u32, out: &mut Vec<u32>) {
        if self.xy.is_empty() {
            return;
        }
        if self.nodes.is_empty() {
            let n = self.xy.len() / 2;
            for k in 0..n {
                let g = (k + n - 1) % n;
                let (ax, ay, bx, by) = self.edge(g);
                if norm2(bx - ax, by - ay) > 1e-9 && self.projection(g, x, y, 0).metric <= limit {
                    out.extend_from_slice(&[li, g as u32]);
                }
            }
            return;
        }
        let mut stack = vec![0];
        let mut keep = Vec::new();
        let n = self.xy.len() / 2;
        while let Some(i) = stack.pop() {
            let node = &self.nodes[i];
            if node.bounds.distance_sq(x, y) > limit * (1.0 + 1e-9) + 1e-12 {
                continue;
            }
            if let Some((a, b)) = node.children {
                stack.push(b);
                stack.push(a);
            } else {
                for &g in &self.order[node.start..node.end] {
                    let (ax, ay, bx, by) = self.edge(g);
                    if norm2(bx - ax, by - ay) > 1e-9 && self.projection(g, x, y, 0).metric <= limit
                    {
                        keep.push(g);
                    }
                }
            }
        }
        keep.sort_unstable_by_key(|&g| (g + 1) % n);
        for g in keep {
            out.extend_from_slice(&[li, g as u32]);
        }
    }
}
#[derive(Clone, Copy)]
struct Hit {
    metric: f64,
    x: f64,
    y: f64,
    sq: f64,
    g: usize,
}
impl Hit {
    fn empty(x: f64, y: f64) -> Self {
        Self {
            metric: f64::INFINITY,
            x,
            y,
            sq: f64::INFINITY,
            g: usize::MAX,
        }
    }
}
#[derive(Default)]
struct State {
    arena: HashMap<u32, Vec<Boundary>>,
    next: u32,
    xy: Vec<f64>,
    handles: Vec<u32>,
    loop_offsets: Vec<u32>,
    output: Vec<f64>,
    ids: Vec<u32>,
    candidates: Vec<u32>,
    candidate_values: Vec<f64>,
    offsets: Vec<u32>,
}
thread_local! {static STATE:RefCell<State>=RefCell::new(State::default());}
#[no_mangle]
pub extern "C" fn bq_f64(length: usize) -> *mut f64 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        s.xy.resize(length, 0.0);
        s.xy.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn bq_handles(length: usize) -> *mut u32 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        s.handles.resize(length, 0);
        s.handles.as_mut_ptr()
    })
}
/// Upload offsets count XY scalars and include both zero and the final length.
#[no_mangle]
pub extern "C" fn bq_loop_offsets(length: usize) -> *mut u32 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        s.loop_offsets.resize(length, 0);
        s.loop_offsets.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn bq_upload() -> u32 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        if s.xy.len() % 2 != 0
            || s.loop_offsets.first() != Some(&0)
            || s.loop_offsets.last().map(|&n| n as usize) != Some(s.xy.len())
            || s.loop_offsets.iter().any(|n| n % 2 != 0)
            || s.loop_offsets.windows(2).any(|w| w[0] > w[1])
        {
            return 0;
        }
        let Some(id) = s.next.checked_add(1) else {
            return 0;
        };
        let b = s.loop_offsets.windows(2)
            .map(|w| Boundary::build(s.xy[w[0] as usize..w[1] as usize].to_vec()))
            .collect();
        s.next = id;
        s.arena.insert(id, b);
        id
    })
}
#[no_mangle]
pub extern "C" fn bq_release(handle: u32) {
    STATE.with(|s| {
        s.borrow_mut().arena.remove(&handle);
    })
}
#[no_mangle]
pub extern "C" fn bq_query(policy: u32, algorithm: u32, candidates: bool) -> i32 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        if policy > 3
            || algorithm != 2
            || s.xy.len() % 2 != 0
            || s.handles
                .iter()
                .any(|h| *h == 0 || !s.arena.contains_key(h))
        {
            return -1;
        }
        let State {
            arena,
            xy,
            handles,
            output,
            ids,
            candidates: out,
            candidate_values,
            offsets,
            ..
        } = &mut *s;
        // Compose resident sets without copying their immutable coordinates.
        // Empty loops remain present so published IDs retain the caller order.
        let loops: Vec<&Boundary> = handles.iter().flat_map(|h| arena[h].iter()).collect();
        output.clear();
        ids.clear();
        out.clear();
        candidate_values.clear();
        offsets.clear();
        offsets.push(0);
        for pt in xy.chunks_exact(2) {
            let (x, y) = (pt[0], pt[1]);
            let mut best = Hit::empty(x, y);
            let mut li = u32::MAX;
            for (i, b) in loops.iter().enumerate() {
                if policy == 3 {
                    for (g, p) in b.xy.chunks_exact(2).enumerate() {
                        let dx = p[0] - x;
                        let dy = p[1] - y;
                        let d = dx * dx + dy * dy;
                        if d.is_nan() || d < best.metric {
                            best = Hit {
                                metric: d,
                                x: p[0],
                                y: p[1],
                                sq: d,
                                g,
                            };
                            li = i as u32;
                        }
                    }
                } else {
                    let mut local = Hit::empty(x, y);
                    b.search(x, y, policy, &mut local, candidates);
                    if local.metric < best.metric {
                        best = local;
                        li = i as u32;
                    }
                }
            }
            let distance = if policy == 1 {
                best.metric
            } else {
                best.metric.sqrt()
            };
            output.extend_from_slice(&[distance, best.x, best.y, best.sq]);
            ids.extend_from_slice(&[
                li,
                if li == u32::MAX {
                    u32::MAX
                } else {
                    best.g as u32
                },
            ]);
            if candidates {
                let start = out.len();
                let limit = best.metric * (1.0 + 1e-9) + 1e-12;
                for (i, b) in loops.iter().enumerate() {
                    b.candidates(x, y, limit, i as u32, out);
                }
                for pair in out[start..].chunks_exact(2) {
                    let b = loops[pair[0] as usize];
                    let hit = b.projection(pair[1] as usize, x, y, 0);
                    candidate_values.extend_from_slice(&[hit.x, hit.y, hit.sq]);
                }
            }
            offsets.push((out.len() / 2) as u32);
        }
        0
    })
}
#[no_mangle]
pub extern "C" fn bq_output() -> *const f64 {
    STATE.with(|s| s.borrow().output.as_ptr())
}
#[no_mangle]
pub extern "C" fn bq_ids() -> *const u32 {
    STATE.with(|s| s.borrow().ids.as_ptr())
}
#[no_mangle]
pub extern "C" fn bq_candidates() -> *const u32 {
    STATE.with(|s| s.borrow().candidates.as_ptr())
}
#[no_mangle]
pub extern "C" fn bq_offsets() -> *const u32 {
    STATE.with(|s| s.borrow().offsets.as_ptr())
}
#[no_mangle]
pub extern "C" fn bq_candidate_values() -> *const f64 {
    STATE.with(|s| s.borrow().candidate_values.as_ptr())
}

#[no_mangle]
pub extern "C" fn bq_segment(
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    x: f64,
    y: f64,
    clamp: bool,
) -> *const f64 {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        s.output.clear();
        s.output.extend_from_slice(&project_segment([ax, ay], [bx, by], [x, y], 0, clamp));
        let dx = bx - ax;
        let dy = by - ay;
        s.output
            .push(if dx * dx + dy * dy == 0.0 { 1.0 } else { 0.0 });
        s.output.as_ptr()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinct_tiny_edge_and_unclamped_policies() {
        let a = [0.0, 0.0];
        let b = [5e-7, 0.0];
        let p = [2e-7, 1.0];
        assert!(project_segment(a, b, p, 0, true)[0] > 0.0);
        assert_eq!(project_segment(a, b, p, 1, true)[0], 0.0);
        assert_eq!(project_segment(a, b, p, 2, true)[0], 0.0);
        assert_eq!(
            project_segment(a, [1.0, 0.0], [2.0, 1.0], 0, false),
            [2.0, 0.0, 1.0]
        );
        assert_eq!(
            project_segment([-0.0, -0.0], [-0.0, -0.0], [1.0, 1.0], 0, true)[0].to_bits(),
            (-0.0f64).to_bits()
        );
    }
    #[test]
    fn index_matches_complete_linear_hits_and_closing_ties() {
        let xy = (0..80)
            .flat_map(|i| {
                let t = i as f64 * std::f64::consts::TAU / 80.0;
                [t.cos() * 20.0, t.sin() * 20.0]
            })
            .collect();
        let b = Boundary::build(xy);
        for (x, y) in [
            (0.0, 0.0),
            (1.0, 19.0),
            (-21.0, 5.0),
            (100.0, 100.0),
            (20.0, 0.0),
        ] {
            for policy in 0..3 {
                let mut expected = Hit::empty(x, y);
                for k in 0..b.xy.len() / 2 {
                    let g = if policy == 0 {
                        (k + b.xy.len() / 2 - 1) % (b.xy.len() / 2)
                    } else {
                        k
                    };
                    let h = b.projection(g, x, y, policy);
                    if h.metric < expected.metric {
                        expected = h;
                    }
                }
                let mut actual = Hit::empty(x, y);
                b.search(x, y, policy, &mut actual, false);
                assert_eq!(
                    [
                        actual.metric.to_bits(),
                        actual.x.to_bits(),
                        actual.y.to_bits(),
                        actual.sq.to_bits(),
                        actual.g as u64
                    ],
                    [
                        expected.metric.to_bits(),
                        expected.x.to_bits(),
                        expected.y.to_bits(),
                        expected.sq.to_bits(),
                        expected.g as u64
                    ]
                );
            }
        }
        let square = Boundary::build(vec![0.0, 0.0, 2.0, 0.0, 2.0, 2.0, 0.0, 2.0]);
        let mut h = Hit::empty(1.0, 1.0);
        square.search(1.0, 1.0, 0, &mut h, false);
        assert_eq!(h.g, 3);
        let mut ids = Vec::new();
        square.candidates(1.0, 1.0, 1.0 * (1.0 + 1e-9) + 1e-12, 0, &mut ids);
        assert_eq!(ids, vec![0, 3, 0, 0, 0, 1, 0, 2]);
    }
    #[test]
    fn packed_offsets_validate_atomically_and_keep_empty_loop_ids() {
        STATE.with(|s| *s.borrow_mut() = State::default());
        bq_f64(8);
        STATE.with(|s| s.borrow_mut().xy.copy_from_slice(&[0.0, 0.0, 2.0, 0.0, 8.0, 0.0, 10.0, 0.0]));
        for offsets in [vec![], vec![2, 8], vec![0, 3, 8], vec![0, 6, 4, 8], vec![0, 10], vec![0, 4]] {
            STATE.with(|s| s.borrow_mut().loop_offsets = offsets);
            assert_eq!(bq_upload(), 0);
            STATE.with(|s| { assert!(s.borrow().arena.is_empty()); assert_eq!(s.borrow().next, 0); });
        }
        STATE.with(|s| s.borrow_mut().loop_offsets = vec![0, 0, 4, 4, 8]);
        let id = bq_upload();
        assert_eq!(id, 1);
        bq_handles(1);
        STATE.with(|s| s.borrow_mut().handles[0] = id);
        bq_f64(4);
        STATE.with(|s| s.borrow_mut().xy.copy_from_slice(&[1.0, 1.0, 9.0, 1.0]));
        assert_eq!(bq_query(0, 2, true), 0);
        STATE.with(|s| {
            let s = s.borrow();
            assert_eq!(s.ids, vec![1, 1, 3, 1]);
            assert_eq!(s.offsets, vec![0, 2, 4]);
            assert_eq!(s.candidates, vec![1, 1, 1, 0, 3, 1, 3, 0]);
        });
        bq_release(id);
        assert_eq!(bq_query(0, 2, false), -1);
    }
    #[test]
    fn released_handle_is_rejected_without_reuse() {
        bq_f64(4);
        STATE.with(|s| s.borrow_mut().xy.copy_from_slice(&[0.0, 0.0, 2.0, 0.0]));
        bq_loop_offsets(2);
        STATE.with(|s| s.borrow_mut().loop_offsets.copy_from_slice(&[0, 4]));
        let id = bq_upload();
        bq_handles(1);
        STATE.with(|s| s.borrow_mut().handles[0] = id);
        bq_f64(2);
        assert_eq!(bq_query(0, 2, false), 0);
        bq_release(id);
        bq_release(id);
        assert_eq!(bq_query(0, 2, false), -1);
        STATE.with(|s| s.borrow_mut().loop_offsets[1] = 2);
        assert!(bq_upload() > id);
    }
}
