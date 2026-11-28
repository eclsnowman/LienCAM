// Scan the OLD (polygon) and NEW (bitmap stack) tray move lists for the long hops.
import { readFileSync } from 'node:fs'
const A = JSON.parse(readFileSync('H:/dev/LienCAM-archive/wt-evidence-2026-11/fable-tray/moves-H-polygon.json', 'utf8'))
const B = JSON.parse(readFileSync('H:/dev/LienCAM-archive/wt-evidence-2026-11/fable-tray/moves-Z-stack25.json', 'utf8'))
const d2 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
const d3 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)
function stats(m) {
  let fed = 0, rap = 0, tf = 0, tr = 0
  for (let i = 1; i < m.length; i++) {
    const l = d3(m[i - 1], m[i])
    if (m[i].type === 'rapid') { rap += l; tr += l / 5000 * 60 } else { fed += l; tf += l / (m[i].feed || 1200) * 60 }
  }
  return { n: m.length, fedMm: fed, rapidMm: rap, fedS: tf, rapidS: tr }
}
console.log('A', stats(A)); console.log('B', stats(B))
// hops in B: rapid up at same XY (>0.2) then rapids; list the XY-travel of the rapid run
const hops = []
for (let i = 1; i < B.length; i++) {
  const p = B[i - 1], m = B[i]
  if (m.type === 'rapid' && m.z - p.z > 0.2 && d2(p, m) < 1e-6) {
    let j = i; while (j + 1 < B.length && B[j + 1].type === 'rapid') j++
    hops.push({ i, j, from: p, to: B[j], xy: d2(p, B[j]) })
  }
}
hops.filter(h => h.xy > 60).sort((a, b) => b.xy - a.xy).slice(0, 12).forEach(h =>
  console.log('hop', h.i, h.j, h.from.x.toFixed(1), h.from.y.toFixed(1), h.from.z, '->', h.to.x.toFixed(1), h.to.y.toFixed(1), h.to.z, h.xy.toFixed(1)))
// for each candidate, find in A a run of fed moves at that z (+-0.6) that starts near from and ends near to
const cands = hops.filter(h => h.xy > 60)
for (const h of cands) {
  for (let i = 0; i < A.length; i++) {
    if (A[i].type !== 'feed' || d2(A[i], h.from) > 6 || Math.abs(A[i].z - h.from.z) > 0.6) continue
    for (let j = i + 1; j < Math.min(A.length, i + 4000); j++) {
      if (A[j].type !== 'feed') break
      if (d2(A[j], h.to) < 6 && Math.abs(A[j].z - h.to.z) < 0.6) {
        let len = 0; for (let k = i + 1; k <= j; k++) len += d3(A[k - 1], A[k])
        console.log('MATCH hop', h.i, 'A', i, j, 'fed len', len.toFixed(1), 'roles', [...new Set(A.slice(i, j + 1).map(m => m.role))].join(','), 'z', A[i].z, A[j].z)
        break
      }
    }
  }
}
