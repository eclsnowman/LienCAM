use geometry_core::{in_region, norm3};
use std::{cell::RefCell, collections::HashMap};

const EPS: f64 = 1e-9;
const NEIGHBORS: [(isize,isize);8] = [(-1,-1),(0,-1),(1,-1),(-1,0),(1,0),(-1,1),(0,1),(1,1)];
const MAX_ENTRIES: usize = 8 * 1024 * 1024;

/// One heap entry in 12 bytes (the index fits u32: sc_init caps nx*ny), so more of the
/// frontier stays in cache. Only the distance is compared, exactly as before.
#[derive(Clone,Copy)]
#[repr(C,packed(4))]
struct Entry { distance: f64, index: u32 }
#[derive(Default)]
struct Heap(Vec<Entry>);
impl Heap {
    // The same binary-heap steps as before (same comparisons, same moves, so the same pop
    // order and ties); only the slice bounds checks are gone. Every index is below len.
    fn push(&mut self, index: usize, distance: f64) {
        let entry = Entry { distance, index: index as u32 };
        let mut at = self.0.len(); self.0.push(entry);
        let v = &mut self.0[..];
        while at > 0 {
            let parent = (at-1)>>1;
            // SAFETY: parent < at < v.len()
            let p = unsafe { *v.get_unchecked(parent) };
            if p.distance <= distance { break; }
            unsafe { *v.get_unchecked_mut(at) = p; } at = parent;
        }
        unsafe { *v.get_unchecked_mut(at) = entry; }
    }
    fn pop(&mut self) -> Option<(usize,f64)> {
        let root = *self.0.first()?;
        let tail = self.0.pop().unwrap();
        if self.0.is_empty() { return Some((root.index as usize,root.distance)); }
        let v = &mut self.0[..];
        let len = v.len();
        let mut at = 0;
        loop {
            let left = 2*at+1;
            if left >= len { break; }
            let right = left+1;
            // The same child as `right if right < len && right < left else left`, picked
            // with a select instead of an unpredictable branch.
            // SAFETY: left < len, and right is read only when right < len.
            let child = if right < len {
                left + unsafe { (v.get_unchecked(right).distance < v.get_unchecked(left).distance) as usize }
            } else { left };
            let c = unsafe { *v.get_unchecked(child) };
            if c.distance >= tail.distance { break; }
            unsafe { *v.get_unchecked_mut(at) = c; } at = child;
        }
        unsafe { *v.get_unchecked_mut(at) = tail; } Some((root.index as usize,root.distance))
    }
}

#[derive(Clone,Copy,Default)]
struct Point { xyz: [f64;3], key: usize }
struct Segment { a: Point, b: Point, used: bool }
#[derive(Default)]
// Phases: count, prefix, fill, ready, full scan.
struct Index {
    starts: Vec<u32>, next: Vec<u32>, cells: Vec<u32>,
    phase: u8, cursor: usize, pending: Option<(usize,usize,usize)>, total: usize,
}
#[derive(Default)]
// Phases: segments, adjacency, open starts, closed starts, walk, ready.
struct Contour {
    phase: u8, cursor: usize, level_index: usize, level: f64,
    segments: Vec<Segment>, by_key: HashMap<usize,Vec<usize>>,
    starts: Vec<usize>, active: Option<(usize,Point)>,
    xyz: Vec<f64>, offsets: Vec<u32>,
}
#[derive(Default)]
struct State {
    nx: usize, ny: usize, floats: [Vec<f64>;6], inside: Vec<u8>, rings: Vec<u32>,
    seed: usize, heap: Heap, index: Index, contour: Contour,
    step: f64, levels: usize, mask_cursor: usize,
    /// 1 for an inside node whose distance is not final yet; 0 outside or once it is
    /// settled (popped from the heap at its own value). One byte read per neighbour.
    open: Vec<u8>,
    /// Relax-only copy of the samples, x y z per node, so one neighbour is one cache line.
    xyz: Vec<f64>,
}
thread_local! { static STATE: RefCell<State> = RefCell::new(State::default()); }

#[no_mangle]
pub extern "C" fn sc_init(nx: usize, ny: usize) -> i32 {
    if nx < 2 || ny < 2 || nx.checked_mul(ny).is_none_or(|n| n > u32::MAX as usize / 3) { return -1; }
    STATE.with(|state| {
        let n = nx*ny;
        *state.borrow_mut() = State { nx, ny, inside: vec![0;n],
            floats: Default::default(), ..State::default() };
    }); 0
}
#[no_mangle]
pub extern "C" fn sc_f64(slot: usize, len: usize) -> *mut f64 {
    STATE.with(|s| { let mut s=s.borrow_mut(); s.floats[slot].resize(len,0.0); s.floats[slot].as_mut_ptr() })
}
#[no_mangle]
pub extern "C" fn sc_rings(len: usize) -> *mut u32 {
    STATE.with(|s| { let mut s=s.borrow_mut(); s.rings.resize(len,0); s.rings.as_mut_ptr() })
}
#[no_mangle]
pub extern "C" fn sc_inside() -> *mut u8 { STATE.with(|s| s.borrow_mut().inside.as_mut_ptr()) }

/// Grid coordinates are constructed with the same multiply/add as the callers.
/// Mask batches are bounded independently of field relaxation.
#[no_mangle]
pub extern "C" fn sc_mask_step(limit: usize, x0: f64, y0: f64, dx: f64, dy: f64) -> i32 {
    STATE.with(|s| {
        let mut s=s.borrow_mut();
        for _ in 0..limit {
            let i=s.mask_cursor;
            if i == s.inside.len() { return 1; }
            let x=x0+(i%s.nx) as f64*dx; let y=y0+(i/s.nx) as f64*dy;
            s.inside[i]=in_region(x,y,&s.floats[4],&s.rings) as u8;
            s.mask_cursor+=1;
        } 0
    })
}
#[no_mangle]
pub extern "C" fn sc_seed_step(limit: usize) -> i32 {
    STATE.with(|s| {
        let mut s=s.borrow_mut();
        for _ in 0..limit {
            if s.seed==0 && s.floats[3].len()!=s.inside.len() { let n=s.inside.len();s.floats[3]=vec![f64::INFINITY;n]; }
            if s.seed==0 && s.open.len()!=s.inside.len() { s.open=s.inside.clone(); }
            let i=s.seed;
            if i == s.inside.len() { return 1; }
            s.seed+=1;
            if s.inside[i]==0 { continue; }
            let (x,y)=(i%s.nx,i/s.nx);
            let boundary=x==0 || y==0 || x==s.nx-1 || y==s.ny-1 || NEIGHBORS.iter().any(|&(dx,dy)| {
                s.inside[(y as isize+dy) as usize*s.nx+(x as isize+dx) as usize]==0
            });
            if boundary {
                // Optional distance to a continuous boundary between samples. The
                // caller owns the boundary; relaxation retains the surface metric.
                let distance=s.floats[5].get(i).copied().filter(|d| d.is_finite()).unwrap_or(0.0);
                s.floats[3][i]=distance; s.heap.push(i,distance);
            }
        } 0
    })
}
#[no_mangle]
pub extern "C" fn sc_relax_step(limit: usize) -> i32 {
    STATE.with(|s| {
        let mut s=s.borrow_mut();
        if s.xyz.len()!=3*s.inside.len() {
            let n=s.inside.len(); let mut xyz=vec![0.0;3*n];
            for k in 0..n { xyz[3*k]=s.floats[0][k]; xyz[3*k+1]=s.floats[1][k]; xyz[3*k+2]=s.floats[2][k]; }
            s.xyz=xyz;
        }
        let s=&mut *s;
        for _ in 0..limit {
            let Some((i,distance))=s.heap.pop() else { s.xyz=Vec::new(); return 1; };
            if distance != s.floats[3][i] { continue; }
            s.open[i]=0;
            let (x,y)=((i%s.nx) as isize,(i/s.nx) as isize);
            for (dx,dy) in NEIGHBORS {
                let (xx,yy)=(x+dx,y+dy);
                if xx<0 || yy<0 || xx>=s.nx as isize || yy>=s.ny as isize { continue; }
                let next=yy as usize*s.nx+xx as usize;
                // A settled node cannot improve: weights are never negative, the heap pops in
                // rising order and rounding is monotone, so distance + weight >= its distance.
                // Skipping it before the weight leaves every distance bit-identical.
                if s.open[next]==0 { continue; }
                let (a,b)=(&s.xyz[3*i..3*i+3],&s.xyz[3*next..3*next+3]);
                let weight=norm3(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
                let candidate=distance+weight;
                if candidate+EPS < s.floats[3][next] { s.floats[3][next]=candidate; s.heap.push(next,candidate); }
            }
        } 0
    })
}

impl State {
    fn cell_range(&self, bl: usize) -> Option<(usize,usize)> {
        if bl%self.nx==self.nx-1 || bl+self.nx+1>=self.inside.len() { return None; }
        let corners=[bl,bl+1,bl+self.nx,bl+self.nx+1];
        if corners.iter().any(|&i| self.inside[i]==0) { return None; }
        let field=&self.floats[3];
        let low=corners.iter().fold(f64::INFINITY,|v,&i| v.min(field[i]));
        let high=corners.iter().fold(f64::NEG_INFINITY,|v,&i| v.max(field[i]));
        if low==high || low.is_nan() || high.is_nan() { return None; }
        let mut first=if low.is_finite() { (low/self.step).floor() as usize+1 } else { self.levels+1 };
        first=first.max(1);
        while first>1 && (first-1) as f64*self.step>low { first-=1; }
        while first<=self.levels && first as f64*self.step<=low { first+=1; }
        let mut last=self.levels.min((high/self.step).ceil() as usize);
        while last>0 && last as f64*self.step>high { last-=1; }
        while last<self.levels && (last+1) as f64*self.step<=high { last+=1; }
        (first<=last).then_some((first,last))
    }
    fn edge_point(&self,a:usize,b:usize,key:usize) -> Point {
        let denominator=self.floats[3][b]-self.floats[3][a];
        let t=if denominator.abs()<=EPS {0.5} else {((self.contour.level-self.floats[3][a])/denominator).clamp(0.0,1.0)};
        let mut xyz=[0.0;3];
        for (axis,out) in xyz.iter_mut().enumerate() { *out=self.floats[axis][a]+(self.floats[axis][b]-self.floats[axis][a])*t; }
        Point {xyz,key}
    }
    fn segment_cell(&mut self,bl:usize) {
        if bl%self.nx==self.nx-1 || bl+self.nx+1>=self.inside.len() {return;}
        let (br,tl,tr)=(bl+1,bl+self.nx,bl+self.nx+1);
        if [bl,br,tl,tr].iter().any(|&i| self.inside[i]==0) {return;}
        let mut crossings=Vec::with_capacity(4);
        // Integer edge identities replace strings, preserving all edge ordering.
        for (a,b,key) in [(bl,br,2*bl),(br,tr,2*br+1),(tl,tr,2*tl),(bl,tl,2*bl+1)] {
            if (self.floats[3][a]>=self.contour.level)!=(self.floats[3][b]>=self.contour.level) {
                crossings.push(self.edge_point(a,b,key));
            }
        }
        let pairs: &[(usize,usize)]=if crossings.len()==2 { &[(0,1)] }
            else if crossings.len()==4 {
                let center=(((0.0+self.floats[3][bl])+self.floats[3][br])+self.floats[3][tr])+self.floats[3][tl];
                if center/4.0>=self.contour.level { &[(0,1),(2,3)] } else { &[(0,3),(1,2)] }
            } else { &[] };
        for &(a,b) in pairs { self.contour.segments.push(Segment {a:crossings[a],b:crossings[b],used:false}); }
    }
}

#[no_mangle]
pub extern "C" fn sc_index_begin(step: f64, levels: usize, scan: i32) -> i32 {
    if !step.is_finite() || step<=0.0 || levels>u32::MAX as usize-2 {return -2;}
    STATE.with(|s| {
        let mut s=s.borrow_mut(); s.step=step; s.levels=levels;
        s.index=Index::default();
        if scan!=0 || levels+2>MAX_ENTRIES || (levels>0 && (levels+2)*2>MAX_ENTRIES) {s.index.phase=4;return -1;}
        s.index.starts=vec![0;levels+2];
        if levels==0 {s.index.phase=3;}
        0
    })
}
#[no_mangle]
pub extern "C" fn sc_index_step(limit: usize) -> i32 {
    STATE.with(|s| {
        let mut s=s.borrow_mut();
        for _ in 0..limit {
            match s.index.phase {
                3 => return 1, 4 => return -1,
                1 => {
                    let level=s.index.cursor;
                    if level>s.levels {
                        s.index.cells=vec![0;s.index.total]; s.index.next=s.index.starts.clone();
                        s.index.cursor=0; s.index.phase=2; continue;
                    }
                    let total=s.index.starts[level+1]+s.index.starts[level];
                    s.index.starts[level+1]=total; s.index.cursor+=1;
                }
                _ => {
                    if let Some((bl,level,last))=s.index.pending {
                        if s.index.phase==0 {
                            s.index.total+=1;
                            if s.index.total>MAX_ENTRIES.saturating_sub(s.index.starts.len()*2) {
                                s.index=Index {phase:4,..Index::default()};return -1;
                            }
                            s.index.starts[level+1]+=1;
                        } else {
                            let at=s.index.next[level] as usize; s.index.cells[at]=bl as u32; s.index.next[level]+=1;
                        }
                        s.index.pending=if level<last {Some((bl,level+1,last))} else {None};
                    } else {
                        let bl=s.index.cursor;
                        if bl>=s.nx*(s.ny-1) {
                            s.index.cursor=1;
                            s.index.phase=if s.index.phase==0 {1} else {3};
                            continue;
                        }
                        s.index.cursor+=1;
                        if let Some((first,last))=s.cell_range(bl) { s.index.pending=Some((bl,first,last)); }
                    }
                }
            }
        } 0
    })
}
#[no_mangle]
pub extern "C" fn sc_index_ptr(cells: i32) -> *const u32 {
    STATE.with(|s| {let s=s.borrow(); if cells!=0 {s.index.cells.as_ptr()} else {s.index.starts.as_ptr()} })
}
#[no_mangle]
pub extern "C" fn sc_index_len(cells: i32) -> usize {
    STATE.with(|s| {let s=s.borrow(); if cells!=0 {s.index.cells.len()} else {s.index.starts.len()} })
}
#[no_mangle]
pub extern "C" fn sc_contour_begin(level_index: usize) -> i32 {
    STATE.with(|s| {
        let mut s=s.borrow_mut();
        if level_index==0 || level_index>s.levels || s.index.phase<3 {return -1;}
        s.contour=Contour {level_index,level:level_index as f64*s.step,offsets:vec![0],..Contour::default()}; 0
    })
}
#[no_mangle]
pub extern "C" fn sc_contour_step(limit: usize) -> i32 {
    STATE.with(|s| {
        let mut s=s.borrow_mut();
        for _ in 0..limit {
            match s.contour.phase {
                0 => {
                    let cursor=s.contour.cursor;
                    let level=s.contour.level_index;
                    let indexed=s.index.phase==3;
                    let len=if indexed {(s.index.starts[level+1]-s.index.starts[level]) as usize} else {s.nx*(s.ny-1)};
                    if cursor==len {s.contour.phase=1;s.contour.cursor=0;continue;}
                    let bl=if indexed {s.index.cells[s.index.starts[level] as usize+cursor] as usize} else {cursor};
                    s.segment_cell(bl);s.contour.cursor+=1;
                }
                1 => {
                    let i=s.contour.cursor;
                    if i==s.contour.segments.len() {s.contour.phase=2;s.contour.cursor=0;continue;}
                    let (a,b)=(s.contour.segments[i].a.key,s.contour.segments[i].b.key);
                    s.contour.by_key.entry(a).or_default().push(i);s.contour.by_key.entry(b).or_default().push(i);
                    s.contour.cursor+=1;
                }
                2 | 3 => {
                    // Stable open-segment-first partition is the old sort's exact order.
                    let i=s.contour.cursor;
                    if i==s.contour.segments.len() {
                        s.contour.cursor=0;s.contour.phase+=1;continue;
                    }
                    let seg=&s.contour.segments[i];
                    let open=s.contour.by_key[&seg.a.key].len()==1 || s.contour.by_key[&seg.b.key].len()==1;
                    if open==(s.contour.phase==2) {s.contour.starts.push(i);}
                    s.contour.cursor+=1;
                }
                4 => {
                    if let Some((i,point))=s.contour.active {
                        let seg=&mut s.contour.segments[i];seg.used=true;
                        let point=if seg.a.key==point.key {seg.b} else {seg.a};
                        s.contour.xyz.extend(point.xyz);
                        let next=s.contour.by_key[&point.key].iter().copied().find(|&j| !s.contour.segments[j].used);
                        s.contour.active=next.map(|j| (j,point));
                        if next.is_none() {let end=s.contour.xyz.len() as u32;s.contour.offsets.push(end);}
                    } else {
                        let cursor=s.contour.cursor;
                        if cursor==s.contour.starts.len() {s.contour.phase=5;return 1;}
                        let i=s.contour.starts[cursor];s.contour.cursor+=1;
                        let seg=&s.contour.segments[i];
                        if seg.used {continue;}
                        let start_at_a=s.contour.by_key[&seg.a.key].len()==1 || s.contour.by_key[&seg.b.key].len()!=1;
                        let point=if start_at_a {seg.a} else {seg.b};
                        s.contour.xyz.extend(point.xyz);s.contour.active=Some((i,point));
                    }
                }
                _ => return 1,
            }
        } 0
    })
}
#[no_mangle]
pub extern "C" fn sc_output() -> *const f64 {STATE.with(|s| s.borrow().contour.xyz.as_ptr())}
#[no_mangle]
pub extern "C" fn sc_offsets() -> *const u32 {STATE.with(|s| s.borrow().contour.offsets.as_ptr())}
#[no_mangle]
pub extern "C" fn sc_paths() -> usize {STATE.with(|s| s.borrow().contour.offsets.len()-1)}
#[no_mangle]
pub extern "C" fn sc_free() {STATE.with(|s| *s.borrow_mut()=State::default());}
