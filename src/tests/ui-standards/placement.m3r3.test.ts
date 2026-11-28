// @vitest-environment jsdom
//
// M3 R3 (docs/ui/RULES.md, "Where a command lives"): nothing gets lost. Every ribbon button runs a
// registered command, so command search finds it; every registered command is found by command
// search under its own label; a command shows one icon everywhere (ribbon and search); and
// docs/ui/PLACEMENT.md, the list of where each command lives, matches the registry.
// The gaps that exist today are listed by name below; each list only shrinks.
// Rewrite PLACEMENT.md after a change: UPDATE_PLACEMENT=1 npx vitest run src/tests/ui-standards/placement.m3r3.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { workspaceRegistry } from '../../ui2/registry'
import { ribbonLook } from '../../ui2/shell/ribbonLook'
import { searchCommands } from '../../commands/search'
import { resolveMessage } from '../../notices'
import type { CommandId } from '../../commands/types'

const PLACEMENT = path.resolve('docs/ui/PLACEMENT.md')

/** Ribbon buttons with only a `run` (not in command search yet). Owed: give each a command. */
const OWED_SEARCH = [
  'model/design-insert/design.importPart',
  'sketch/sketch-import.insert/sketch-import.derive',
  'sketch/sketch-import.insert/sketch-import.fit-arcs',
  'toolpath/sketch-input.group/sketch-input.open',
]

/** Ribbon buttons naming a command nobody registers yet (the button falls back to its `run`). */
// Repinned (zoom-audit side finding, 11-04): Design's Image is registered now (model.image), so
// nothing is owed; the check stays, and a new unregistered button fails it again.
const OWED_COMMANDS: string[] = []

/** A ribbon button that borrows another command's id for its availability but does its own thing,
 *  so it draws its own icon. Owed: give it a command of its own. */
const OWED_ICON = [
  'toolpath feeds: ribbon feeds, command tools.open tool',
]

const reg = workspaceRegistry
const places = reg.ribbonPlaces()
const commands = reg.commandRegistry.list()
const label = (key: string) => resolveMessage(key as never)

function placementTable(): string {
  const ribbon = new Map<string, string[]>()
  for (const p of places) {
    const id = p.action.commandId ?? `(run only) ${p.action.id}`
    ribbon.set(id, [...(ribbon.get(id) ?? []), `${p.workspace} › ${label(p.group.captionKey)}`])
  }
  const rows = commands.map(c => {
    const where = ribbon.get(c.id)
    ribbon.delete(c.id)
    return `| \`${c.id}\` | ${label(c.labelKey)} | ${c.place} | ${where?.join('; ') ?? 'search only'} | ${c.icon ?? 'none'} | ${c.shortcut ?? ''} |`
  })
  const orphans = [...ribbon].map(([id, where]) => `| \`${id}\` | (not registered) | | ${where.join('; ')} | | |`)
  return [
    '# Where each command lives',
    '',
    'Generated from the New UI registry by `src/tests/ui-standards/placement.m3r3.test.ts`; do not edit by',
    'hand. Rewrite it with `UPDATE_PLACEMENT=1 npx vitest run src/tests/ui-standards/placement.m3r3.test.ts`.',
    'Every command here is in command search. "search only" means no ribbon button runs it (menus,',
    'shortcuts, modes and cards may still offer it).',
    '',
    `${commands.length} commands, ${places.length} ribbon buttons.`,
    '',
    '| Command | Label | Workspace | Ribbon | Icon | Shortcut |',
    '|---|---|---|---|---|---|',
    ...rows.sort(),
    ...orphans.sort(),
    '',
  ].join('\n')
}

describe('M3 R3: nothing gets lost', () => {
  it('finds the registry', () => {
    expect(commands.length).toBeGreaterThan(200)
    expect(places.length).toBeGreaterThan(100)
  })

  it('every ribbon button runs a registered command (so command search finds it), apart from the owed list', () => {
    const runOnly = places.filter(p => p.action.commandId === undefined).map(p => `${p.workspace}/${p.group.id}/${p.action.id}`)
    expect(runOnly.sort()).toEqual(OWED_SEARCH)
    const unknown = places
      .filter(p => p.action.commandId !== undefined && reg.commandRegistry.get(p.action.commandId as CommandId) === undefined)
      .map(p => `${p.action.id} -> ${p.action.commandId}`)
    expect(unknown.sort()).toEqual(OWED_COMMANDS)
  })

  it('command search finds every registered command under its own label', () => {
    const lost: string[] = []
    for (const c of commands) {
      const words = label(c.labelKey)
      if (words.trim() === '' || words === c.labelKey) { lost.push(`${c.id}: no label`); continue }
      const hits = searchCommands(reg.commandRegistry, words, { context: { workspace: c.place === 'global' ? 'setup' : c.place }, resolve: resolveMessage, limit: 1000 })
      if (!hits.some(h => h.id === c.id)) lost.push(`${c.id}: "${words}" does not find it`)
    }
    expect(lost).toEqual([])
  })

  it('a command shows one icon: the ribbon draws the same icon command search shows', () => {
    const differ: string[] = []
    for (const p of places) {
      const c = p.action.commandId === undefined ? undefined : reg.commandRegistry.get(p.action.commandId as CommandId)
      if (c?.icon === undefined) continue
      const drawn = ribbonLook(p.action, c).icon
      if (drawn !== undefined && drawn !== c.icon) differ.push(`${p.workspace} ${p.action.id}: ribbon ${drawn}, command ${c.id} ${c.icon}`)
    }
    expect(differ.sort()).toEqual(OWED_ICON)
  })

  it('docs/ui/PLACEMENT.md matches the registry', () => {
    const table = placementTable()
    if (process.env.UPDATE_PLACEMENT === '1') writeFileSync(PLACEMENT, table)
    let committed = ''
    // a Windows checkout may turn the file's line endings into CRLF (autocrlf): compare the text, not the bytes
    try { committed = readFileSync(PLACEMENT, 'utf8').replace(/\r\n/g, '\n') } catch { /* missing: fails below */ }
    expect(committed, 'PLACEMENT.md is stale: rewrite it with UPDATE_PLACEMENT=1').toBe(table)
  })
})

/** Commands with no icon of their own today; the number only falls (an icon-only button needs one). */
// WO-3469: regenerate PLACEMENT.md for the Starter vises command and its ribbon entry.
const OWED_ICONLESS = 143

describe('M3 R3: every command has an icon', () => {
  it('no new command without an icon, and the owed number is kept exact', () => {
    const iconless = commands.filter(c => c.icon === undefined).length
    expect(iconless, 'a new command needs an icon from the set').toBeLessThanOrEqual(OWED_ICONLESS)
    expect(iconless, 'fewer commands lack an icon now: lower OWED_ICONLESS').toBe(OWED_ICONLESS)
  })
})
