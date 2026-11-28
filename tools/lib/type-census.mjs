// P5-3: the computed-style census of a screen and the tier check over it (docs/design/UI-DESIGN-RULES.md
// sections 3 and 5). `census` runs in the page; `checkTier` runs anywhere.

/** Sizes each tier may use (UI-DESIGN-RULES section 3). Control's tier adds the 15/14/13 set. */
export const TIERS = {
  desk: { sizes: [28, 14, 13, 12, 11.5, 11, 10], fieldHeights: [26], buttonHeights: [28, 26, 20, 24] },
  control: { sizes: [40, 28, 16, 15, 14, 13], fieldHeights: [26, 30, 40, 32], buttonHeights: [30, 40, 32, 28, 26, 24, 20, 44] },
}
/** Sizes only the Control tier owns: a desk window never shows them (28 is the desk read-out size too). */
export const CONTROL_ONLY = [15, 16, 40]

/** Runs in the page: one row per visible element that draws text or is a control. */
export function census(rootSelector) {
  const root = document.querySelector(rootSelector)
  if (!root) throw new Error(`census root not found: ${rootSelector}`)
  // DOM rectangles include CSS zoom; tier tokens and computed font sizes are logical px.
  // Accumulate every ancestor's zoom, including a frame's own zoom for framed inputs.
  const zoomOf = element => {
    let zoom = 1
    for (let node = element; node; node = node.parentElement) zoom *= parseFloat(getComputedStyle(node).zoom) || 1
    return zoom
  }
  const rows = []
  for (const el of root.querySelectorAll('*')) {
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none') continue
    const tag = el.tagName
    const isControl = tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA'
    if (tag === 'INPUT' && ['checkbox', 'radio', 'hidden'].includes(el.type)) continue
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ').trim()
    const text = isControl && tag !== 'BUTTON' ? (el.value || el.placeholder || '') : own
    if (!isControl && !own) continue
    if (tag === 'SVG' || el.closest('svg')) continue
    // a kit field is a frame around its input: the frame is the field the operator sees
    const frame = tag === 'INPUT' || tag === 'SELECT' ? el.closest('.kit-number, .kit-select, .kit-text, .ui2-machine-stored-number') : null
    const fr = frame ? frame.getBoundingClientRect() : r
    rows.push({
      role: tag === 'BUTTON' ? (el.closest('.kit-window-nav') ? 'row' : 'button') : tag === 'SELECT' ? 'select' : tag === 'INPUT' || tag === 'TEXTAREA' ? 'field' : 'text',
      testid: el.getAttribute('data-testid') || '', cls: String(el.className).split(' ').slice(0, 2).join(' '),
      text: String(text).slice(0, 40), size: parseFloat(cs.fontSize), family: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
      weight: cs.fontWeight, h: Math.round(fr.height / zoomOf(frame || el) * 10) / 10, w: Math.round(r.width / zoomOf(el)),
      numeric: /^[-+]?\d[\d.,]*\s*(mm|in|%|rpm|ms|mm\/min|ipm|V|A|Hz|deg|°)$/i.test(String(text).trim()),
    })
  }
  return rows
}

const isNarrowIcon = row => row.role === 'button' && row.text === '' && row.w <= row.h + 2

/** Findings over census rows for a tier: off-scale size, off-tier size, off-scale height, default 13.33 text,
 *  numbers in sans. A finding is a string. */
export function checkTier(rows, tier) {
  const t = TIERS[tier]
  const out = []
  for (const r of rows) {
    const at = `${r.role} "${r.text}" (${r.testid || r.cls})`
    if (!t.sizes.includes(r.size)) out.push(`off-scale ${r.size}px: ${at}`)
    else if (tier === 'desk' && CONTROL_ONLY.includes(r.size)) out.push(`control-tier ${r.size}px in a desk window: ${at}`)
    if (r.role === 'field' || r.role === 'select') { if (!t.fieldHeights.includes(Math.round(r.h))) out.push(`field height ${r.h}: ${at}`) }
    if (r.role === 'button' && !isNarrowIcon(r) && !t.buttonHeights.includes(Math.round(r.h))) out.push(`button height ${r.h}: ${at}`)
    if (r.numeric && r.role !== 'button' && r.family !== 'JetBrains Mono') out.push(`number in ${r.family}: ${at}`)
  }
  return out
}

/** Distinct (family, size) counts, for a human to read. */
export function summarize(rows) {
  const m = new Map()
  for (const r of rows) { const k = `${r.family} ${r.size}px`; m.set(k, (m.get(k) ?? 0) + 1) }
  return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`)
}
