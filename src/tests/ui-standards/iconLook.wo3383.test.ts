// WO-3383 (design W2a, spec v1.1 section 8.0, the owner 11-03: "One look per surface ... designed intentionally,
// not haphazardly or hodgepodge"). Every ribbon band, in every workspace and every mode (Form, Relief,
// Drawing, Nest), draws each button with its own icon in the band's one register: command solids
// everywhere but the Sketch band, sketch flats only there. Two commands never share a drawing. No icon is
// letters alone, and no idle icon is red. The New UI imports no stock icon set.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as icons from '../../components/icons/ui2'
import { CHROME_GLYPHS } from '../../components/kit/actions/chromeGlyphs'
import type { RibbonActionSpec, RibbonGroupRegistration } from '../../ui2/registry/types'

const { workspaceRegistry } = await import('../../ui2/registry/default')
const { ribbonLook } = await import('../../ui2/shell/ribbonLook')
const { WORKSPACES } = await import('../../commands/types')

const REGISTER: Readonly<Record<string, 'solid' | 'flat'>> = (icons as { UI2_ICON_REGISTER?: Record<string, 'solid' | 'flat'> }).UI2_ICON_REGISTER ?? {}

interface Place { band: string; group: string; action: RibbonActionSpec; key: string; icon: string | undefined }
function bands(): Place[] {
  const out: Place[] = []
  const seen = new Set<string>()
  const take = (band: string, groups: readonly RibbonGroupRegistration[]) => {
    for (const group of groups) for (const action of group.actions) {
      // one command, one key: a mode's Exit is the same command in every mode band (its own icon per register)
      const key = action.commandId ?? `${group.id}/${action.id}`
      if (seen.has(`${band}|${key}`)) continue
      seen.add(`${band}|${key}`)
      const command = action.commandId === undefined ? undefined : workspaceRegistry.commandRegistry.get(action.commandId)
      out.push({ band, group: group.id, action, key, icon: ribbonLook(action, command).icon })
    }
  }
  for (const w of WORKSPACES) {
    workspaceRegistry.exitMode(w)
    take(w, workspaceRegistry.ribbonGroups(w))
    for (const m of workspaceRegistry.modes(w)) {
      workspaceRegistry.enterMode(m.id)
      take(`${w}:${m.id}`, workspaceRegistry.ribbonGroups(w))
      workspaceRegistry.exitMode(w)
    }
  }
  return out
}
const PLACES = bands()
// a sketch on a face shows the Sketch tools inside Model, so its band is a sketch band too
const isSketchBand = (band: string) => band === 'sketch' || band.startsWith('sketch:') || band.endsWith(':sketch.face')
// Owner 2026-11-09: "I hate the fucking angled play buttons." Transport uses the upright
// outlined glyphs; the general solid-register rule must never undo that specific choice again.
const TRANSPORT: Readonly<Record<string, string>> = {
  'simulate.rewind': 'step-first', 'simulate.playPause': 'step-next', 'simulate.skipEnd': 'step-last',
}

describe('WO-3383 one icon look per surface', () => {
  it('finds the bands it checks: every workspace and every mode', () => {
    const names = new Set(PLACES.map(p => p.band))
    for (const b of ['setup', 'sketch', 'model', 'toolpath', 'simulate', 'model:form', 'model:relief', 'model:drawing']) expect(names, b).toContain(b)
    expect(PLACES.length).toBeGreaterThan(200)
  })

  it('gives every ribbon button, in every band and mode, an icon from the set', () => {
    const bare = PLACES.filter(p => p.icon === undefined || !(icons.UI2_ICON_IDS.includes(p.icon) || (TRANSPORT[p.key] === p.icon && Object.hasOwn(CHROME_GLYPHS, p.icon)))).map(p => `${p.band}/${p.group}/${p.action.id}`)
    expect(bare).toEqual([])
  })

  it('keeps the band register, with the owner-approved upright transport exception', () => {
    const wrong = PLACES.filter(p => p.icon !== undefined)
      .filter(p => TRANSPORT[p.key] !== undefined ? p.icon !== TRANSPORT[p.key] : REGISTER[p.icon!] !== (isSketchBand(p.band) ? 'flat' : 'solid'))
      .map(p => `${p.band}/${p.action.id}: ${p.icon} is ${REGISTER[p.icon!] ?? 'unregistered'}`)
    expect(wrong).toEqual([])
  })

  it('never lets two commands share a drawing', () => {
    const byIcon = new Map<string, Set<string>>()
    for (const p of PLACES) if (p.icon !== undefined) byIcon.set(p.icon, (byIcon.get(p.icon) ?? new Set()).add(p.key))
    const shared = [...byIcon].filter(([, keys]) => keys.size > 1).map(([id, keys]) => `${id}: ${[...keys].sort().join(', ')}`)
    expect(shared).toEqual([])
  })

  it('puts letters only inside a badge, and paints no idle icon red', () => {
    for (const id of icons.UI2_ICON_IDS) {
      const svg = icons.ui2IconSvg(id)
      // a letter sits on a badge (the rounded-square constraint badge or a round tag), never alone
      if (/<text/.test(svg)) expect(/<rect[^>]*rx="(?:[3-9]|1\d)(?:\.\d+)?"[^>]*fill="var\(--ic-acc-fill2?\)"|<circle[^>]*fill="var\(--ic-acc-fill2?\)"/.test(svg), `${id} letters off a badge`).toBe(true)
      // --err only for what the command takes away (the remove tag, trim-away): a stop or contact icon is neutral while idle
      if (['op-stop', 'collisions'].includes(id)) expect(svg, `${id} red while idle`).not.toContain('var(--err)')
    }
  })

  it('imports no stock icon set anywhere in src/ui2', () => {
    const root = path.resolve(__dirname, '../../ui2')
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name)
        if (statSync(file).isDirectory()) walk(file)
        else if (/\.(tsx?|mts)$/.test(name) && /from 'lucide-react'/.test(readFileSync(file, 'utf8'))) hits.push(path.relative(root, file))
      }
    }
    walk(root)
    expect(hits).toEqual([])
  })
})
