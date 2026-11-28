// @vitest-environment jsdom
// M3 B8 (lead review of round 6): the classic setup words the New UI Work origin card reuses are in German,
// French and Spanish too, so a card in those languages no longer reads half English.
//   1 Every SetupModal word the card's files name has a de, fr and es text (stored default names
//     "Setup 1" / "Setup n" / "G54" and the bare axis letters stay English by design).
//   2 The card in German shows the mode names, the plate's Back / Front, the readout and the pick button
//     in German.
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { SetupDialog } = await import('../../ui2/setup/SetupDialog')
const { SetupFormCard } = await import('../../ui2/setup/SetupFormCard')
const { loadCatalog } = await import('../../i18n/catalogs')
const { applyLanguage } = await import('../../i18n')
const SetupHost = () => <><SetupDialog /><SetupFormCard /></>

const AREA = 'setup-stock-tools-machine-post'
// stored names (posted files stay English) and bare axis or placeholder-only words
const ENGLISH_BY_DESIGN = new Set(['setup_1', 'setup', 'setup_2', 'g', 'x', 'y', 'z', 'y_2', 'z_2', 'stockOption', 'offsetOwner'])
const ROOT = path.resolve(__dirname, '../..')
const cardFiles = [
  ...fs.readdirSync(path.join(ROOT, 'ui2/setup')).filter(f => /\.tsx?$/.test(f)).map(f => path.join(ROOT, 'ui2/setup', f)),
  path.join(ROOT, 'components/modals/useSetupForm.ts'),
]
const cardKeys = [...new Set(cardFiles.flatMap(f => [...fs.readFileSync(f, 'utf8').matchAll(/SetupModal\.([A-Za-z0-9_]+)/g)].map(m => m[1])))]
  .filter(k => !ENGLISH_BY_DESIGN.has(k)).sort()

function geo(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 }, size: { x: 80, y: 60, z: 20 }, center: { x: 40, y: 30, z: 10 } },
  } as ImportedGeometry
}
const state = () => useCamStore.getState()
const q = (id: string) => screen.queryByTestId(id)

beforeEach(() => {
  act(() => {
    state().newProject()
    state().closeModal()
    state().setWorkspace('cam')
    state().addGeometry(geo('p1'))
  })
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    enterWCSGizmoMode: () => {}, exitWCSGizmoMode: () => {}, setWCSOrigin: () => {}, setZeroPointPreview: () => {},
    getStockBounds: () => ({ min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 } }),
  }
})
afterEach(async () => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__cncViewport
  await act(async () => { await applyLanguage('en') })
})

describe('the setup words the Work origin card shows, in de / fr / es', () => {
  it('the card names its words', () => {
    expect(cardKeys.length).toBeGreaterThan(80)
  })

  it.each(['de', 'fr', 'es'])('%s has a text for every one of them', async (lang) => {
    const setup = ((await loadCatalog(lang))[AREA] as Record<string, unknown> | undefined)?.SetupModal as Record<string, unknown> | undefined
    const missing = cardKeys.filter(k => typeof setup?.[k] !== 'string' && typeof setup?.[k] !== 'object')
    expect(missing).toEqual([])
  })

  it('the card in German reads German', async () => {
    await act(async () => { await applyLanguage('de') })
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    // the origin tiles carry one-word labels in every language since c4bfb86462 (spec 6.6: none wraps)
    expect(q('setup-origin-mode-corner')?.textContent).toBe('Ecke')
    expect(q('setup-origin-mode-bore')?.textContent).toBe('Bohrung')
    expect(q('setup-corner-plate')?.textContent).toMatch(/Hinten \(Y\+\)[\s\S]*Vorne \(Y−\)/)
    expect(q('setup-origin-readout')?.textContent).toMatch(/^Nullpunkt/)
    expect(q('setup-pick-stock-corner')?.textContent).toContain('Rohteil und Nullpunkt in der Ansicht wählen')
  })
})
