import { fixturePath, runEvidencePath } from '../lib/evidence-paths.mjs'
// Compose the measured browser captures; no generated or reconstructed UI.
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
const out = runEvidencePath(path.resolve('.test-scratch/src/tests/evidence/hold-card', process.env.HOLD_CARD_ROUND === '2' ? 'round2' : ''))
const facts = JSON.parse(fs.readFileSync(fixturePath(path.join(out, 'facts.json')), 'utf8'))
for (const mode of ['toolChange', 'clampPause']) {
  await sharp({ create: { width: 3360, height: 979, channels: 3, background: '#0d1117' } })
    .composite(await Promise.all(['before', 'after'].map(async (phase, i) => ({ input: await sharp(path.join(out, `${phase}-${mode}-outlined.png`)).toBuffer(), left: i * 1680, top: 0 }))))
    .png().toFile(runEvidencePath(path.join(out, `${mode}-side-by-side.png`)))
  const crops = await Promise.all(['before', 'after'].map(async phase => {
    const b = facts[phase].holds[mode].card
    const left = Math.max(0, Math.floor(b.x) - 8), top = Math.max(0, Math.floor(b.y) - 8)
    const width = Math.min(1680 - left, Math.ceil(b.width) + 16), height = Math.min(979 - top, Math.ceil(b.height) + 16)
    const buffer = await sharp(path.join(out, `${phase}-${mode}-outlined.png`)).extract({ left, top, width, height }).resize(width * 2, height * 2, { kernel: 'nearest' }).png().toBuffer()
    return { buffer, width: width * 2, height: height * 2 }
  }))
  await sharp({ create: { width: crops[0].width + crops[1].width + 16, height: Math.max(...crops.map(c => c.height)), channels: 3, background: '#0d1117' } })
    .composite(crops.map((c, i) => ({ input: c.buffer, left: i ? crops[0].width + 16 : 0, top: 0 })))
    .png().toFile(runEvidencePath(path.join(out, `${mode}-2x.png`)))
}
console.log('Wrote before (left) / after (right) comparisons and 2x crops.')
