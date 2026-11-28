// LATER-23 study only: annotate measured application pictures; never author product moves.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import sharp from 'sharp'

const out = path.resolve(process.env.LEAD_OUT || '.planning/later23')
const read = name => JSON.parse(fs.existsSync(path.join(out, name)) ? fs.readFileSync(path.join(out, name), 'utf8') : gunzipSync(fs.readFileSync(path.join(out, `${name}.gz`))).toString('utf8'))
const dataHash = name => createHash('sha256').update(fs.existsSync(path.join(out, name)) ? fs.readFileSync(path.join(out, name)) : gunzipSync(fs.readFileSync(path.join(out, `${name}.gz`)))).digest('hex')
const write = (name, value) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2) + '\n')
const hash = file => createHash('sha256').update(fs.readFileSync(path.join(out, file))).digest('hex')
const esc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c])
const f = n => Number(n).toFixed(3)
const norm = (a, b) => { const d = Math.hypot(b.x - a.x, b.y - a.y); return { x: (b.x - a.x) / d, y: (b.y - a.y) / d } }
const arcPoints = (a, b) => {
  if (!['arc_cw', 'arc_ccw'].includes(b.type)) return [a, b]
  const start = Math.atan2(a.y - b.cy, a.x - b.cx), end = Math.atan2(b.y - b.cy, b.x - b.cx)
  let sweep = end - start
  if (b.type === 'arc_cw') { while (sweep >= 0) sweep -= 2 * Math.PI }
  else { while (sweep <= 0) sweep += 2 * Math.PI }
  const r = Math.hypot(a.x - b.cx, a.y - b.cy)
  return Array.from({ length: 49 }, (_, i) => ({ x: b.cx + r * Math.cos(start + sweep * i / 48),
    y: b.cy + r * Math.sin(start + sweep * i / 48), z: a.z + (b.z - a.z) * i / 48 }))
}
const colors = ['#ffcc66', '#79dcff', '#d0adff', '#7bffa8', '#ff9cba']
const provenance = read('provenance.json')
const findings = { scope: 'Understanding only; proposed arcs are overlays, not generated or qualified motion.', operations: {}, pictures: {} }
const svgText = (x, y, text, size = 19, color = '#edf4ff') => `<text x="${x}" y="${y}" font-size="${size}" fill="${color}">${esc(text)}</text>`
const lines = (x, y, entries, size = 19, color) => entries.map((v, i) => svgText(x, y + i * (size + 8), v, size, color)).join('')
const poly = (points, color, width = 4, dashed = false) => `<polyline points="${points.map(p => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" ${dashed ? 'stroke-dasharray="8 5"' : ''}/>`
const number = (p, n, color, dx = 0, dy = 0) => `<path d="M${p.x},${p.y} L${p.x + dx},${p.y + dy}" stroke="${color}" stroke-width="2"/><circle cx="${p.x + dx}" cy="${p.y + dy}" r="16" fill="#111b2b" stroke="${color}" stroke-width="3"/>${svgText(p.x + dx - 6, p.y + dy + 7, n, 20, color)}`

for (const kind of ['pocket', 'contour', 'contour-ramp']) {
  const r = read(`${kind}-moves.json`), projection = read(`${kind}-projection.json`), m = r.moves
  assert.equal(r.status, 'ready'); assert.ok(m.length)
  assert.equal(r.project.machine.id, 'liencnc-v2')
  assert.equal(hash(`${kind}-app.png`), provenance.shots[`${kind}-app`].screenshotSha256)
  // Fit a real scene crop above the legend inset without hiding the lower lead arcs.
  // Preserve aspect ratio, record the affine transform, and apply it to every marker.
  const scene = kind === 'pocket'
    ? { left: 500, top: 280, width: 620, height: 490, scale: .9, x: 400, y: 242 }
    : { left: 490, top: 260, width: 620, height: 660, scale: .68, x: 400, y: 242 }
  const screen = p => ({ x: scene.x + (p.x - scene.left) * scene.scale, y: scene.y + (p.y - scene.top) * scene.scale })
  const b = projection.basis
  const project = p => screen({ x: b[0].x + p.x * (b[1].x - b[0].x) + p.y * (b[2].x - b[0].x),
    y: b[0].y + p.x * (b[1].y - b[0].y) + p.y * (b[2].y - b[0].y) })
  const groups = []
  for (let i = 0; i < m.length; i++) {
    if (!i || m[i].role !== m[i - 1].role) groups.push({ role: m[i].role, start: i, end: i })
    else groups.at(-1).end = i
  }
  const lastCut = m.findLastIndex(x => x.role === 'cut'), A = m[lastCut]
  const T = norm(m[lastCut - 1], A), N = { x: -T.y, y: T.x }
  // Both measured paths run clockwise around the part / counterclockwise around the pocket:
  // their left side is respectively exterior / cleared interior. Verify the specific heading.
  if (kind === 'pocket') assert.ok(T.x < -.99)
  else if (kind === 'contour-ramp') assert.ok(T.y < -.99)
  const radius = 1.5, center = { x: A.x + radius * N.x, y: A.y + radius * N.y }
  const end = { x: A.x + radius * (T.x + N.x), y: A.y + radius * (T.y + N.y), z: A.z }
  const proposed = { label: 'Study overlay only', fromMove: lastCut + 1, from: A, type: 'arc_ccw',
    radius, cx: center.x, cy: center.y, ...end, feed: 250,
    feedPolicy: 'Illustrated 250 mm/min; implementation must resolve min(tool lead-out feed, cut feed).',
    liftPolicy: 'Move the existing final lift to the arc endpoint; no added lift; stop before vertical retract.',
    requires: 'Whole cutter/holder/fixture/stock sweep proof, coverage and posted G2/G3 verification before implementation.' }
  if (kind === 'contour') {
    // The current profile exit begins tangent to the final cut but rises immediately.
    assert.equal(m[lastCut + 1].role, 'lead_out')
    const exit = m.filter(x => x.role === 'lead_out').slice(-24)
    proposed.currentExit = { start: A, end: exit.at(-1), count: exit.length }
    // Use the CURRENT quarter's measured radius, direction and endpoint. Change only its
    // Z law for the proposed flat departure. No invented seam or approach.
    const E = exit.at(-1), R = Math.hypot(E.x - A.x, E.y - A.y) / Math.SQRT2
    proposed.radius = R; proposed.x = E.x; proposed.y = E.y
    proposed.cx = A.x + N.x * R; proposed.cy = A.y + N.y * R
    proposed.z = A.z
    // Determine the circle's direction from the actual incoming tangent.
    const radial = { x: A.x - proposed.cx, y: A.y - proposed.cy }
    proposed.type = radial.x * T.y - radial.y * T.x > 0 ? 'arc_ccw' : 'arc_cw'
  }
  const radial = { x: A.x - proposed.cx, y: A.y - proposed.cy }
  const sign = proposed.type === 'arc_ccw' ? 1 : -1
  const tangent = { x: -sign * radial.y / proposed.radius, y: sign * radial.x / proposed.radius }
  proposed.startJoinAngleDeg = Math.acos(Math.max(-1, Math.min(1, tangent.x * T.x + tangent.y * T.y))) * 180 / Math.PI
  assert.ok(proposed.startJoinAngleDeg < .001)
  assert.ok(Math.abs(Math.hypot(proposed.x - proposed.cx, proposed.y - proposed.cy) - proposed.radius) < .001)
  const counts = m.reduce((o, x) => (o[x.role] = (o[x.role] || 0) + 1, o), {})
  const selected = kind === 'pocket'
    ? [groups[0], groups.find(g => g.role === 'helix'), groups.filter(g => g.role === 'stepover').at(-1), groups.filter(g => g.role === 'cut').at(-1), groups.at(-1)]
    : kind === 'contour'
      ? [groups[0], groups.filter(g => g.role === 'lead_in').at(-1), groups.filter(g => g.role === 'cut').at(-1), groups.filter(g => g.role === 'lead_out').at(-1), groups.at(-1)]
      : [groups[0], groups.find(g => g.role === 'ramp'), groups.filter(g => g.role === 'ramp').at(-1), groups.filter(g => g.role === 'cut').at(-1), groups.at(-1)]
  assert.ok(selected.every(Boolean))
  const range = g => `m${g.start + 1}-${g.end + 1}`
  const z = g => `${f(m[Math.max(0, g.start - 1)].z - r.z0)} -> ${f(m[g.end].z - r.z0)}`
  const title = kind === 'pocket' ? 'Pocket: helix, existing wall join, final departure'
    : kind === 'contour' ? 'Contour: existing clear-space quarter arcs'
      : 'Contour: ramp already provides the entry'
  const details = kind === 'pocket' ? [
    ['Approach above stock', `${range(selected[0])}; then m5 to Z+1, F900.`, 'm5 is above stock, not a cutting plunge.'],
    ['Helix is already the entry', `${range(selected[1])}; Z ${z(selected[1])}.`, 'F350; retain the helix and next-level link.'],
    ['Keep the existing arc pair', `${range(selected[2])}; F450 at Z-5.500.`, 'CW then CCW; continue left onto wall.'],
    ['Complete the wall and overlap', `${range(selected[3])}; Z-5.500.`, 'Feed varies 450-900; no wall lap is trimmed.'],
    ['Departure at the finished wall', `${range(selected[4])}; Z+5 then +15.`, 'Today: lift at wall. Proposed: arc, then lift.'],
  ] : kind === 'contour' ? [
    ['Approach in open side space', `${range(selected[0])}; above the side-arc start.`, 'Stock XY margin 0; 6 mm cutter.'],
    ['Second-level descending arc', `${range(selected[1])}; Z ${z(selected[1])}.`, '24 feed segments, F900; XY tangent only.'],
    ['Cut the complete profile', `${range(selected[2])}; includes seam overlap.`, 'Keep profile coverage and interlevel policy.'],
    ['Existing rising quarter arc', `${range(selected[3])}; Z ${z(selected[3])}.`, '24 feed segments; proposed: hold cut Z.'],
    ['Depart before lifting vertically', `${range(selected[4])}; existing final lift.`, 'Proposed: lift from flat arc end, same count.'],
  ] : [
    ['Approach to feed plane', `${range(selected[0])}; m3 stops 1 mm above stock.`, 'No added side-entry arc.'],
    ['First profile ramp', `${range(selected[1])}; F350.`, 'The ramp is the lead-in. Keep it.'],
    ['Next level stays on the profile', `${range(selected[2])}; F350.`, 'No helical biarc between levels.'],
    ['Finish the full profile', `${range(selected[3])}; F900 at Z-5.500.`, 'Keep the lap and overlap before departure.'],
    ['Final departure', `${range(selected[4])}; Z+5 then +15.`, 'Optional one-arc exit; never a second entry.'],
  ]
  findings.operations[kind] = { count: m.length, roles: counts, groups, selected, zReference: 'All picture Z values relative to setup WCS origin / stock top',
    sourceScreenshot: `${kind}-app.png`, moveDump: `${kind}-moves.json`, sceneCrop: scene, proposed }
  for (const mode of kind === 'contour-ramp' ? ['current'] : ['current', 'proposed']) {
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1680" height="979"><g font-family="Arial, sans-serif">`
    svg += '<rect x="286" y="145" width="805" height="92" rx="8" fill="#132136" stroke="#7598ba"/>'
    svg += svgText(303, 175, `LATER-23 | ${kind.toUpperCase()} | ${mode.toUpperCase()}`, 23, mode === 'proposed' ? '#7bffa8' : '#ffcc66')
    svg += svgText(303, 203, title, 19)
    svg += svgText(303, 225, mode === 'proposed' ? 'PROPOSAL OVERLAY ONLY - measured app scene crop below; original retained' : 'MEASURED APP SCENE CROP - numbered groups reference the saved move dump', 14)
    svg += '<rect x="1110" y="145" width="562" height="770" rx="9" fill="#101d30" stroke="#7598ba"/>'
    svg += svgText(1128, 177, 'What each move is doing', 24)
    details.forEach((row, i) => {
      const y = 213 + i * 113
      svg += number({ x: 1145, y: y - 5 }, i + 1, colors[i])
      svg += lines(1172, y, row, 18, colors[i])
      const g = selected[i], points = [m[Math.max(0, g.start - 1)]]
      for (let j = g.start; j <= g.end; j++) points.push(...arcPoints(m[Math.max(0, j - 1)], m[j]).slice(1))
      svg += poly(points.map(project), colors[i], 3)
      let p = projection.moves[Math.round((g.start + g.end) / 2)]
      if (i === 0) p = projection.moves[g.end]
      if (i === 4) p = projection.moves[g.start]
      svg += number(screen(p), i + 1, colors[i], [-35, 30, -35, 0, 40][i], [30, -32, -28, -28, 30][i])
    })
    svg += lines(1128, 814, ['Z is relative to stock top / setup WCS.', `${m.length} moves | LienCNC V2 | 1680x979 | DPR 1`, 'Original screenshot + source/settings retained.'], 16)
    if (mode === 'proposed') {
      svg += poly(arcPoints(A, proposed).map(project), '#7bffa8', 6, true)
      const E = project(proposed)
      svg += `<circle cx="${E.x}" cy="${E.y}" r="${3 * scene.scale * Math.hypot(b[1].x - b[0].x, b[1].y - b[0].y)}" fill="none" stroke="#7bffa8" stroke-dasharray="5 5"/>`
      svg += number(E, 'P', '#7bffa8', -35, 40)
    }
    // A larger, dimensioned departure inset uses the exact measured final cutting tangent.
    svg += '<rect x="295" y="704" width="790" height="205" rx="9" fill="#132136" stroke="#7598ba"/>'
    svg += svgText(311, 732, mode === 'proposed' ? 'P: one flat quarter-circle, then the existing vertical lift' : 'Departure detail: measured final cutting point', 19)
    const insetScale = Math.min(20, 50 / proposed.radius)
    const inset = p => ({ x: 450 + (p.x - A.x) * insetScale, y: 810 - (p.y - A.y) * insetScale })
    svg += poly([inset({ x: A.x - 4 * T.x, y: A.y - 4 * T.y }), inset(A)], '#d0adff', 4)
    const Q = mode === 'proposed' ? proposed : A, qp = inset(Q)
    if (mode === 'proposed') svg += poly(arcPoints(A, proposed).map(inset), '#7bffa8', 5, true)
    svg += `<circle cx="${qp.x}" cy="${qp.y}" r="${mode === 'proposed' ? 3 * insetScale : 7}" fill="none" stroke="#7bffa8" stroke-dasharray="5 5"/>`
    svg += lines(640, 762, mode === 'proposed' ? [
      `R ${f(proposed.radius)} mm; tool D6 dashed.`,
      `Start XY ${f(A.x)}, ${f(A.y)}.`,
      `End XY ${f(proposed.x)}, ${f(proposed.y)}.`,
      `Hold Z ${f(A.z - r.z0)}; study feed 250 mm/min.`,
      'Stop before vertical lift. Clearance NOT yet proved.',
    ] : [`m${lastCut + 1}: XY ${f(A.x)}, ${f(A.y)}.`, `Z ${f(A.z - r.z0)}; heading ${f(T.x)}, ${f(T.y)}.`,
      kind === 'contour' ? 'Today\'s exit quarter also rises in Z.' : 'Today: vertical retract at the cutting endpoint.',
      'Colored paths / numbers are measured move groups.'], 17)
    svg += '</g></svg>'
    const file = `${kind}-${mode}-numbered.png`
    fs.rmSync(path.join(out, file), { force: true })
    const crop = await sharp(path.join(out, `${kind}-app.png`)).extract({ left: scene.left, top: scene.top, width: scene.width, height: scene.height })
      .resize(Math.round(scene.width * scene.scale), Math.round(scene.height * scene.scale)).png().toBuffer()
    const clear = Buffer.from('<svg width="825" height="689"><rect width="825" height="689" fill="#0d121a"/></svg>')
    await sharp(path.join(out, `${kind}-app.png`)).composite([{ input: clear, top: 238, left: 285 },
      { input: crop, top: scene.y, left: scene.x }, { input: Buffer.from(svg) }]).png().toFile(path.join(out, file))
    findings.pictures[file] = { background: `${kind}-app.png`, backgroundSha256: hash(`${kind}-app.png`),
      moveDumpSha256: dataHash(`${kind}-moves.json`), screenshotSha256: hash(file), mode,
      generatedAt: new Date().toISOString(), source: provenance.shots[`${kind}-app`],
      annotationScriptSha256: createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex') }
  }
}
write('findings.json', findings)
const templatePath = process.env.VERDICT_TEMPLATE || new URL('./lib/lead-verdict-template.html', import.meta.url)
const template = fs.readFileSync(templatePath, 'utf8')
const css = template.match(/<style>([\s\S]*?)<\/style>/)[1]
const script = template.match(/<script>([\s\S]*?)<\/script>/)[1]
const img = name => `data:image/png;base64,${fs.readFileSync(path.join(out, name)).toString('base64')}`
const report = `<html><head><meta charset="utf-8"><title>LATER-23</title><style>${css}
.wrap{max-width:1600px}.half img{max-height:none} .pair{flex-direction:column}.half{width:100%} .meta{color:#b2c3d5}</style></head><body><div class="wrap">
<h1>LATER-23: understand the leads before changing motion</h1><p>2026-11-24 | Study only | No product changes | Chamfer untouched</p>
<div class="toolbar"><button class="export-btn" onclick="exportVerdicts()">Export verdicts</button><button class="v-btn" onclick="clearAll()">Clear all</button><span id="counter"></span></div><textarea id="out" readonly></textarea>
<p>These are real New UI pictures on LienCNC V2, with measured move numbers. Dashed green additions are design overlays, not generated or qualified toolpaths. All Z labels use the setup WCS origin at stock top. Read each full-size image below. Current Contour lead quarters contain 24 feed segments each in the dump; true G2/G3 lead output remains an implementation requirement. Pocket's selected CW/CCW wall-entry pair is already stored as true arcs.</p>
${['pocket', 'contour'].map((kind, i) => `<div class="card" data-id="P${i + 1}"><h3>P${i + 1}. ${kind === 'pocket' ? 'Keep the entry and existing arc pairs; add one tangent departure' : 'Keep the existing entry; make its final departure flat before lifting'} <span class="badge">Effort M; motion risk</span></h3>
<p>${kind === 'pocket' ? 'The final wall approach already has CW/CCW arcs. Keep the helix, those joins, full wall lap and overlap. Add only one tangent R1.5 quarter into the cleared interior, then relocate the existing lift.' : 'Capture uses the New UI Clear space policy with its non-ramp choice (labelled Plunge), stock XY margin 0. The assertion requires lead_in/lead_out and rejects a plunge into stock. Keep today\'s descending entry. For the final exit, keep the proved XY quarter but hold cutting Z until it ends; then retain the existing lift.'}</p>
<div class="pair">${['current', 'proposed'].map(mode => `<div class="half"><div class="label">${mode.toUpperCase()} ${mode === 'proposed' ? '- OVERLAY ONLY' : '- MEASURED'}</div><img src="${img(`${kind}-${mode}-numbered.png`)}"></div>`).join('')}</div>
<p>The wall-to-arc join is tangent in XY. The flat departure also retains the cutting Z slope at that join. It ends at a deliberate stop before vertical retraction. Do not claim an everywhere-tangent 3D path. The dashed D6 tool envelope is context, not sweep proof. Use the existing clearance logic in profileEntry.ts; no forced radius, reverse hook, extra lift or substitute plunge. Resolve the lead feed from the tool (the picture uses 250 mm/min as a study value), and emit true G2/G3.</p>
<div class="verdict-row"><button class="v-btn" onclick="setV(this,'Approve')">Approve</button><button class="v-btn" onclick="setV(this,'Modify')">Modify</button><button class="v-btn" onclick="setV(this,'Reject')">Reject</button><input class="note" placeholder="Notes" oninput="saveNote(this)"></div></div>`).join('')}
<details open><summary>Ramp case: retain its entry and interlevel motion</summary><img style="width:100%" src="${img('contour-ramp-current-numbered.png')}"><p>The 5 mm stock-margin case has ${findings.operations['contour-ramp'].count} moves and no lead_in/lead_out roles. The ramp is its entry. No sideways lead is to be added on top of a ramp.</p></details>
<details><summary>Why this differs from rejected #1290 v1/v2</summary><p>V1's approach reversed by 128-150 deg. V2 added biarcs and a helical biarc level transfer and was also rejected. This study preserves the measured entries, paired Pocket wall joins, wall coverage and interlevel motion. A new departure begins in the existing cutting direction and turns once toward free space. There is no new straight approach into an oppositely-facing arc. The proposed circle geometry establishes a tangent starting heading; it does not establish stock or holder clearance.</p></details>
<details><summary>Reproducibility and implementation conditions</summary><p>Run tools/capture/lead-moves-later23.mjs, then tools/capture/lead-moves-later23-study.mjs. This directory retains each DXF, live draft, complete project/settings/moves, camera projection and capture provenance. Large JSON files are losslessly gzip-compressed after the study. findings.json links annotated image hashes to originals and decompressed move dumps. Measured counts: Pocket ${findings.operations.pocket.count}; Contour arc ${findings.operations.contour.count}; Contour ramp ${findings.operations['contour-ramp'].count}. No safety qualification is claimed.</p><p>After design approval only: reuse profileEntry.ts proof and analytic circular geometry for Pocket/Contour, keep Chamfer bytes unchanged, require I2 0 / I4 0, preserve wall coverage and lift count, resolve lead feeds, verify true posted G2/G3. A candidate that cannot be proved must be explained; never silently replace the selected method with a plunge. Start with the departure changes shown here. Any additional entry change needs a fresh numbered picture.</p></details>
<details><summary>Every measured move group (1-based, inclusive)</summary>${Object.entries(findings.operations).map(([kind, op]) => `<h3>${esc(kind)}</h3><table><tr><th>Moves</th><th>Role</th></tr>${op.groups.map(g => `<tr><td>${g.start + 1}-${g.end + 1}</td><td>${g.role}</td></tr>`).join('')}</table>`).join('')}</details>
</div><script>${script}</script></body></html>`
fs.writeFileSync(path.join(out, 'report.html'), report)
// New evidence only: retain lossless data without repeating the full imported machine profile.
for (const kind of ['pocket', 'contour', 'contour-ramp']) for (const suffix of ['draft', 'moves', 'projection']) {
  const file = path.join(out, `${kind}-${suffix}.json`)
  if (!fs.existsSync(file)) continue
  const original = fs.readFileSync(file), packed = gzipSync(original, { level: 9 })
  fs.writeFileSync(`${file}.gz`, packed)
  assert.deepEqual(gunzipSync(fs.readFileSync(`${file}.gz`)), original)
  fs.rmSync(file)
}
console.log(JSON.stringify({ pictures: Object.keys(findings.pictures), counts: Object.fromEntries(Object.entries(findings.operations).map(([k, v]) => [k, v.count])) }))
