// @vitest-environment jsdom
// Icon audit 2 (one look per surface): a context menu is chrome. Every row of every object menu draws a
// line glyph (no blank row, no command picture, no "fx" badge), the ribbon drop-downs keep their command
// pictures, and the sketch right-click menu names a glyph for each of its rows and groups.
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ContextMenu } from '../../components/kit/surfaces/ContextMenu'
import { menuGlyph, sketchMenuGlyph } from '../../components/kit/surfaces/menuGlyphs'
import { CHROME_GLYPHS } from '../../components/kit/actions/chromeGlyphs'

// the object-menu rows the two audits opened (part, feature chip and row, view face, setup, operation)
const ROWS: ReadonlyArray<readonly [string, string | undefined]> = [
  ['design.editPart', 'model-switch'], ['design.copyToEdit', 'copy-code'], ['object.openProperties', 'parameters'],
  ['part.lock', 'c-fix'], ['part.rename', 'text'], ['place.move', 'move'], ['place.rotate', 'rotate'],
  ['place.dropToFloor', 'drop-floor'], ['place.layOnFace', 'lay-face'], ['place.settle', 'settle'],
  ['part.addToActiveSetup', undefined], ['part.newSetupFromThis', 'setup-new'], ['part.moveToFolder', 'folder'],
  ['part.hide', 'eye'], ['edit', undefined], ['roll', undefined], ['switch', undefined], ['folder', 'folder'],
  ['delete', undefined], ['body', undefined], ['hide-faces', 'eye'], ['fit', undefined], ['views', undefined],
  ['new-sketch', 'new-sketch'], ['done', 'finish'], ['discard', 'cancel'], ['operation.rename', undefined],
  ['operation.suppress', undefined], ['setupRow.makeActive', 'setup-new'], ['setupRow.remove', 'close'],
]

describe('icon audit 2: context menus draw one line register', () => {
  it('resolves every audited row to a line glyph that exists', () => {
    const blank = ROWS.filter(([id, icon]) => { const g = menuGlyph(id, icon); return g === undefined || !(g in CHROME_GLYPHS) }).map(([id]) => id)
    expect(blank).toEqual([])
    expect(menuGlyph('object.openProperties', 'parameters')).not.toBe('parameters')
  })

  it('draws a line glyph in a context menu and the command picture in a ribbon drop-down', () => {
    const items = [{ id: 'object.openProperties', label: 'Open properties', icon: 'parameters', run: () => {} }]
    const ctx = render(<ContextMenu title="Part" items={items} at={{ x: 10, y: 10 }} onClose={() => {}} testId="m1" />)
    const ctxSvg = ctx.baseElement.querySelector('[data-testid="kit-ctxmenu-item-object.openProperties"] svg')
    expect(ctxSvg?.getAttribute('viewBox')).toBe('0 0 16 16')
    expect(ctx.baseElement.querySelector('[data-testid="kit-ctxmenu-item-object.openProperties"] text')).toBeNull()
    ctx.unmount()
    const drop = render(<ContextMenu look="command" title="Inspect" items={items} at={{ x: 10, y: 10 }} onClose={() => {}} testId="m2" />)
    expect(drop.baseElement.querySelector('[data-testid="kit-ctxmenu-item-object.openProperties"] svg')?.getAttribute('viewBox')).toBe('0 0 48 48')
    drop.unmount()
  })

  it('names a glyph for each sketch menu row and group', () => {
    const ids = ['constrain', 'create', 'edit', 'pattern', 'modify', 'transform', 'paste-selection', 'copy-selection',
      'delete-selection', 'toggle-construction', 'edit-pattern', 'break-pattern', 'new-layer', 'show-constraints',
      'constraint-fix', 'constraint-horizontal', 'launch-project']
    expect(ids.filter(id => sketchMenuGlyph(id) === undefined)).toEqual([])
  })
})
