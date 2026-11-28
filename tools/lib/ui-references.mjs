// Approved reference screens and the screens gate (docs/design/references/README.md).
// Pure helpers shared by tools/capture/workspaces.mjs and tools/merge-batch.mjs; covered by
// tools/ui-references.test.mjs.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { shopText } from '../mc/shop-words.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const REFERENCES_DIR = 'docs/design/references'

/** Check sizes (UI-DESIGN-RULES section 7). The first is the owner's screen and the card size. */
export const CHECK_SIZES = [[1680, 979], [1680, 1050], [3840, 2160]]
export const sizeName = ([w, h]) => `${w}x${h}`
export const DEFAULT_SIZE = sizeName(CHECK_SIZES[0])

/** The workspaces, in the order the app shows them; Main is the Home window at launch. */
export const WORKSPACES = ['main', 'setup', 'design', 'toolpath', 'control']

/** Every screen the capture tool takes. Control's tabs are the views of its tab row. */
export const SCREENS = [
  { id: 'main', workspace: 'main' },
  { id: 'setup', workspace: 'setup' },
  { id: 'design', workspace: 'design' },
  { id: 'toolpath', workspace: 'toolpath' },
  ...['main', 'offsets', 'tools', 'probing', 'routines', 'machine']
    .map(view => ({ id: `control-${view}`, workspace: 'control', view })),
]

export const screensOf = workspace => SCREENS.filter(s => s.workspace === workspace).map(s => s.id)

/**
 * The owner's stated exceptions to no-scroll, each with the rule that grants it. A scroll bar inside
 * one of these is reported as allowed, not counted. Add one only with a ruling cited here.
 */
export const ALLOWED_SCROLL = [
  {
    within: '[data-testid="machine-definition-panel"]',
    rule: 'docs/UI-ARCHITECTURE.md, Control tab: "Machine DEFINITION screens are the one stated exception to no-scroll" (owner 2026-08-27, WO-1050); a multi-column layout that fits is still preferred',
  },
]

/**
 * What a scroll bar belongs to. 'list': a list of short rows that is longer than any screen by nature
 * (the G-code listing, the console history, a tool table): at least 8 items, at least 80% of them the
 * same element, median item no taller than 48 px. It scrolls by design and is not a layout fault.
 * 'layout': anything else (the page, a column, a card body, a form), which must fit with no scroll
 * bar at 1680x979 (UI-DESIGN-RULES section 7). 'allowed': inside an ALLOWED_SCROLL screen (`allowedBy`
 * names the rule). Nothing else is excepted by name.
 */
export function scrollKind({ items = 0, sameShare = 0, itemHeight = Infinity, allowedBy = null } = {}) {
  if (allowedBy) return 'allowed'
  return items >= 8 && sameShare >= 0.8 && itemHeight > 0 && itemHeight <= 48 ? 'list' : 'layout'
}

/** Where an approved reference lives: docs/design/references/<workspace>/<screen>-<WxH>.png. */
export function referenceFile(screen, size = DEFAULT_SIZE, repo = REPO) {
  const s = SCREENS.find(x => x.id === screen)
  if (!s) throw new Error(`unknown screen ${screen}`)
  return path.join(repo, REFERENCES_DIR, s.workspace, `${screen}-${size}.png`)
}

/** Screens of a workspace that have an approved reference at a size. */
export function approvedScreens(workspace, { size = DEFAULT_SIZE, repo = REPO, exists = existsSync } = {}) {
  return screensOf(workspace).filter(id => exists(referenceFile(id, size, repo)))
}

/** Files that change what the operator sees (the merge tool's rule, owner 11-10). */
export const visibleFiles = files => files.filter(f => /^src\/.*\.(css|tsx)$/.test(f) && !f.startsWith('src/tests/'))

// Which workspace a visible file draws in. A file in none of these (shell, kit, theme, view, windows)
// can show in any workspace, so it needs all of them.
const OWNERS = [
  ['control', /^src\/(ui2\/(control|control-arrange)|components\/machine)\//],
  ['setup', /^src\/(ui2\/(setup|beds|workholding)|components\/workholding)\//],
  ['design', /^src\/(ui2\/(model|model-modes|model-runtime|sketch|sketch-import|sketch-input)|components\/(sketcher|model3d|sketch3d-shared))\//],
  ['toolpath', /^src\/(ui2\/(toolpath|simulate|operation-card|post)|components\/(toolpath|simulation|cam|opschema))\//],
  ['main', /^src\/ui2\/(home|gallery)\//],
]

/** The workspaces a set of changed files can change, in WORKSPACES order. */
export function workspacesForFiles(files) {
  const hit = new Set()
  for (const f of visibleFiles(files)) {
    const owner = OWNERS.find(([, re]) => re.test(f))
    if (!owner) return [...WORKSPACES]
    hit.add(owner[0])
  }
  return WORKSPACES.filter(w => hit.has(w))
}

/**
 * The SCREENS block a visible PR body carries (pasted from `workspaces.mjs compare`): a line starting
 * "SCREENS:" and one table row per captured screen ("| control-main | 1680x979 | ..."). Returns the
 * workspaces with no row at the owner's size.
 */
export function missingScreens(body, workspaces) {
  const text = String(body || '')
  // A markdown heading ("### SCREENS: ...") counts: lanes paste compare.md under a heading.
  if (!/^\s*(?:#+\s*)?SCREENS:/m.test(text)) return [...workspaces]
  const rows = new Set([...text.matchAll(/^\|\s*([a-z-]+)\s*\|\s*(\d+x\d+)\s*\|/gm)].filter(m => m[2] === DEFAULT_SIZE).map(m => m[1]))
  return workspaces.filter(w => !screensOf(w).some(id => rows.has(id)))
}

/** The rows of the SCREENS table at the owner's size, for the card. */
export function screenRows(body) {
  return [...String(body || '').matchAll(/^\|\s*([a-z-]+)\s*\|\s*(\d+x\d+)\s*\|([^\n]*)$/gm)]
    .filter(m => m[2] === DEFAULT_SIZE && SCREENS.some(s => s.id === m[1]))
    .map(m => ({ screen: m[1], cells: m[3].split('|').map(c => c.trim()).filter(Boolean) }))
}

/** One line per workspace: the approved reference it was compared against, or that none exists yet. */
export function referenceLines(workspaces, opts = {}) {
  return workspaces.map(w => {
    const approved = approvedScreens(w, opts)
    const all = screensOf(w)
    if (!approved.length) return `${w}: no approved reference yet, so this is compared with main only.`
    const gap = all.filter(id => !approved.includes(id))
    return `${w}: compared with the approved reference (${approved.join(', ')})${gap.length ? `; no reference yet for ${gap.join(', ')}` : ''}.`
  })
}

/**
 * The card the merge tool drafts for a PR that changes what the operator sees: the four strings
 * tools/mc/card.mjs takes, with the reference compare in the body. Pictures are the PR's own
 * compare sheets (main | branch | reference) at 1680x979.
 */
export function visibleCard(pr, opts = {}) {
  const workspaces = workspacesForFiles(pr.files || [])
  const rows = screenRows(pr.body)
  // Cards in shop words (P0-3): no PR number, path or team word in what the owner reads. The PR rides in the WO slot.
  const compare = rows.map(r => shopText(`- ${r.screen}: ${r.cells.slice(0, 2).join('; ')}`, `- ${r.screen}: see the pictures`))
  const same = rows.filter(r => !changed(r)).length
  const what = shopText(pr.title, 'A change on the screens below')
  const body = [
    `This changes what you see in ${workspaces.join(', ') || 'the app'}.`,
    what,
    '',
    'Reference compare:',
    ...referenceLines(workspaces, opts).map(l => shopText(`- ${l}`, '- compared with main')),
    ...(compare.length ? ['', 'Measured at 1680x979:', ...compare] : []),
    ...(same ? [`Pictures show only the screens that changed (${rows.length - same} of ${rows.length}).`] : []),
    '',
    'Recommendation: look at the pictures; land it if the new screens look right.',
  ].join('\n')
  return {
    reason: `PR #${pr.number} changes visible screens; only the owner approves what the operator sees`,
    title: `Screens changed: ${what}`.slice(0, 90),
    body,
    options: 'Land it (recommended)|Hold it',
    workOrder: `#${pr.number}`,
    pictures: cardPictures(rows, opts),
  }
}

/** A row whose main-vs-branch cell is not "0.0% of pixels changed". */
const changed = r => !/^0\.0%/.test(r.cells[0] ?? '')

/**
 * Real screens for the card, all 1680x979 at DPR 1: per screen the main and branch captures the PR
 * pushed (named in its Picture column) and the approved reference when one exists. The side-by-side
 * compare sheet is wider than the owner's screen, so it stays in the PR and off the card.
 */
export function cardPictures(rows, { repo = REPO, exists = existsSync } = {}) {
  const out = []
  for (const r of rows.filter(changed)) {
    const files = r.cells.flatMap(c => c.split(/\s+/)).filter(f => /\.png$/.test(f))
    out.push(...files.filter(f => /(^|\/)(main|branch)-[^/]*\.png$/.test(f)))
    const ref = referenceFile(r.screen, DEFAULT_SIZE, repo)
    if (exists(ref)) out.push(path.relative(repo, ref).split(path.sep).join('/'))
  }
  return out
}

/** The card as the PowerShell command CLAUDE.md gives for filing it. */
export function cardCommand(card) {
  const q = s => `'${String(s).replace(/'/g, "''")}'`
  const pics = card.pictures.length ? ` ${q(card.pictures.map(p => `${path.basename(p, '.png')}=${p}`).join(','))}` : ''
  // The WO slot comes before the pictures: pictures in the WO slot are refused by card.mjs.
  return `node tools/mc/card.mjs --needs-eric ${q(card.reason)} ${q(card.title)} ${q(card.body)} ${q(card.options)} ${q(card.workOrder || '')}${pics}`
}
