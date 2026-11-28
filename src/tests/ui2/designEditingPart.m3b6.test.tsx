// @vitest-environment jsdom
//
// M3-B6 round 5: which part am I editing? (option A of the Design active-part plan). The Design
// Browser's header always says "Editing <part>"; its menu lists every part of the project (models
// and imported solids, with the setups that use them), then Rename, New part and Import part. A pick
// on an imported solid opens it as the active part through Edit as model. The tree below shows only
// the part being edited. W2 (workflow plan step 6, approved 10-31) puts a Parts section back above it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { ModelTitle } from '../../ui2/model/ModelSwitcher'
import { registration } from '../../ui2/model/registration'
import { EMPTY_SNAPSHOT, setModelPort, type ModelSnapshot } from '../../ui2/model/modelPort'

const base = useCamStore.getState()
const d = (key: string) => resolveMessage(`ui2-design.m3b6:${key}` as MessageKey)
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, loaded: true, boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, ...over })

const openModelItem = vi.fn(async () => undefined)
const wrap = vi.fn(async () => ({ ok: true }))
beforeEach(() => {
  openModelItem.mockClear(); wrap.mockClear()
  useCamStore.setState({
    workspace: 'part', activeModelItemId: 'm-bracket', openModelItem: openModelItem as never, wrapImportedGeometryAsModelItem: wrap,
    project: {
      ...base.project,
      modelItems: [{ id: 'm-bracket', name: 'Bracket' }, { id: 'm-cover', name: 'Cover plate' }],
      geometry: [geo('g-bracket', 'Bracket body', 'model', { modelItemId: 'm-bracket' }), geo('g-plate', 'Plate.stl', 'stl')],
    } as never,
  })
})
afterEach(() => { cleanup(); useCamStore.setState(base, true) })

const menuRows = () => {
  fireEvent.click(screen.getByTestId('model-switcher-title'))
  return within(screen.getByTestId('model-switcher-switch-menu')).getAllByRole('menuitem').map(i => i.textContent)
}

describe('M3-B6 the Design header says which part is being edited', () => {
  it('reads "Editing Bracket"', () => {
    // Design redo step 2 (audit 3): the open model's badge waits for the model to load; this one has loaded, with no body
    const loaded: ModelSnapshot = { ...EMPTY_SNAPSHOT, loading: false }
    const undo = setModelPort({ snapshot: () => loaded, subscribe: () => () => {}, actions: {} })
    render(<ModelTitle />)
    expect(screen.getByTestId('model-switcher').textContent).toBe(`${d('editing')}Bracket${d('badge2d')}`)
    undo()
  })

  it('its menu lists every part, the imported one marked, then Rename, New part and Import part', () => {
    render(<ModelTitle />)
    expect(menuRows()).toEqual([
      // M3-D2: each part row ends with its 2D or 3D badge (these models have no body yet: 2D)
      `Bracket${d('badge2d')}`, `Cover plate${d('badge2d')}`, `Plate.stl · ${d('imported')}${d('badge3d')}`,
      resolveMessage('ui2-model.wo3310:renameModel' as MessageKey), d('newPart'), d('importPart'),
      // Design redo step 3: back to the Design home (Done, then Design with no part open)
      resolveMessage('ui2-design.s3:designHome' as MessageKey),
    ])
  })

  it('a pick on another model opens it; on an imported solid it opens it as the active part (Edit as model)', () => {
    render(<ModelTitle />)
    menuRows()
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-m-cover'))
    expect(openModelItem).toHaveBeenCalledWith('m-cover')
    menuRows()
    expect(screen.queryByTestId('model-switcher-switch-open-g-plate'), 'the imported solid is in the menu').not.toBeNull()
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-g-plate'))
    expect(wrap).toHaveBeenCalledWith('g-plate')
  })

  // W2 (workflow plan step 6, approved 10-31): a Parts section is back above the open part's own
  // rows, so a new user finds the parts without the header menu (designFindParts.w2 holds it)
  it('the tree lists no other part (the title\'s switch lists them)', () => {
    const ids = (registration.browserSections ?? []).map(s => s.id)
    expect(ids).not.toContain('design-parts')
    // option C (the owner 11-05, rule 7 repin): one list, the Origin folder then the part's Steps;
    // Document and Named views moved to the part's card
    expect(ids.slice(0, 2)).toEqual(['model-origin', 'model-steps'])
  })
})
