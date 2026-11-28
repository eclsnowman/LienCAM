#!/usr/bin/env python3
"""Derive expected.json for the step-conformance fixtures from the generator's
own truth.json (dan335/step-conformance corpus/generated/*.truth.json), NOT from
LienCAM's importer. Usage: derive-expected.py <dir with *.truth.json> <this dir>.
Volume: solids of revolution V = |pi * closed-integral r^2 dz| over the [z, r]
profile (closed along the axis); prisms V = (outer area - hole areas) * height.
Box: support function of each solid over the world axes. Faces: ADVANCED_FACE
count in the .step text (what the file itself says)."""
import json, math, re, sys, glob, os
truth_dir, out_dir = sys.argv[1], sys.argv[2]
N = 4000
def pts(el):
    if 'segment' in el:
        s = el['segment']; return [tuple(s['from']), tuple(s['to'])]
    a = el['arc']; c = a['center']
    return [(c[0] + a['radius'] * math.cos(a['start'] + a['sweep'] * i / N),
             c[1] + a['radius'] * math.sin(a['start'] + a['sweep'] * i / N)) for i in range(N + 1)]
def chain(profile):
    out = []
    for el in profile:
        p = pts(el)
        if out and math.dist(out[-1], p[0]) > 1e-9 and math.dist(out[-1], p[-1]) < 1e-9: p.reverse()
        out += p if not out else p[1:] if math.dist(out[-1], p[0]) < 1e-9 else p
    return out
def seg_pts(profile):  # per-element polyline lists, in order
    return [pts(e) for e in profile]
def int_r2dz(polys):
    # open polyline integral of r^2 dz (trapezoid is exact for lines only with Simpson; refine)
    tot = 0.0
    for p in polys:
        for (z0, r0), (z1, r1) in zip(p, p[1:]):
            tot += (z1 - z0) * (r0*r0 + r0*r1 + r1*r1) / 3.0  # exact for linear r(z)
    return tot
def rev_volume(profile):
    polys = seg_pts(profile)
    # orient chain, then close along the axis (r = 0 adds nothing to r^2 dz)
    return abs(math.pi * int_r2dz(polys))
def shoelace(loop):
    return 0.5 * sum(x0*y1 - x1*y0 for (x0, y0), (x1, y1) in zip(loop, loop[1:] + loop[:1]))
def sub(a, b): return [x - y for x, y in zip(a, b)]
def cross(a, b): return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
def norm(a):
    n = math.sqrt(sum(x*x for x in a)); return [x / n for x in a]
exp = {}
for tf in sorted(glob.glob(os.path.join(truth_dir, '*.truth.json'))):
    name = os.path.basename(tf)[:-len('.truth.json')]
    d = json.load(open(tf)); vol = 0.0
    lo = [math.inf]*3; hi = [-math.inf]*3
    def widen(c, d_):  # c center-ish support values per axis
        pass
    for s in d['solids']:
        vol += rev_volume(s['profile'])
        ax = norm(s['axis']); o = s['origin']
        pp = [p for el in s['profile'] for p in pts(el)]
        for i in range(3):
            k = math.sqrt(max(0.0, 1 - ax[i]**2))
            hi[i] = max(hi[i], o[i] + max(z*ax[i] + r*k for z, r in pp))
            lo[i] = min(lo[i], o[i] + min(z*ax[i] - r*k for z, r in pp))
    for p in d.get('prisms', []):
        ax = norm(p['axis']); x = norm(p['x']); y = cross(ax, x); o = p['origin']
        loops = p['loops']
        def loop_pts(l):
            out = []
            for el in l:
                q = pts(el)
                out += q[:-1]
            return out
        areas = []
        for l in loops:
            lp = loop_pts(l) if isinstance(l, list) else loop_pts(l['elements'] if 'elements' in l else l['pieces'])
            areas.append(abs(shoelace(lp)))
        outer = max(areas); vol += (outer - (sum(areas) - outer)) * p['height']
        outer_l = loops[areas.index(outer)]
        lp = loop_pts(outer_l) if isinstance(outer_l, list) else loop_pts(outer_l.get('elements') or outer_l['pieces'])
        for i in range(3):
            vals = [o[i] + u*x[i] + v*y[i] + h*ax[i] for u, v in lp for h in (0, p['height'])]
            hi[i] = max(hi[i], max(vals)); lo[i] = min(lo[i], min(vals))
    text = open(os.path.join(out_dir, name + '.step'), errors='replace').read()
    exp[name] = {'volume': round(vol, 6), 'bboxMin': [round(v, 6) for v in lo],
                 'bboxMax': [round(v, 6) for v in hi],
                 # a shared definition placed twice (cylinder_twice) draws its faces twice
                 'faces': len(re.findall(r'=\s*ADVANCED_FACE\s*\(', text))
                          * max(1, (len(d['solids']) + len(d.get('prisms', []))) // max(1, len(re.findall(r'MANIFOLD_SOLID_BREP\s*\(', text)))),
                 'solids': len(d['solids']) + len(d.get('prisms', []))}
json.dump(exp, open(os.path.join(out_dir, 'expected.json'), 'w'), indent=1)
print(json.dumps(exp, indent=1))
