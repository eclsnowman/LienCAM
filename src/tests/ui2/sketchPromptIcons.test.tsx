// @vitest-environment jsdom
// ICON-AUDIT-2 #1: in the New UI the sketch prompt bar draws the ribbon's kit icons (the armed tool's
// ribbon icon, the chrome close glyph), never a stock lucide icon beside the kit ribbon. Classic keeps the
// stock icons. Fails on the base: the bar drew lucide icons in both UIs.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { promptBarIcon } from '../../lib/sketch/sketcher/overlays/promptBarIcons'

import '../../ui2/sketch/promptIcons'
import { ribbonToolIcon } from '../../ui2/sketch/tools'

const Stock = () => <svg className="lucide lucide-slash" data-testid="stock" />

afterEach(() => { cleanup();  })

describe('sketch prompt bar icons', () => {
  it('New UI: the armed tool shows its ribbon icon, Cancel the chrome close glyph, the idle bar none', () => {

    const tool = render(<>{promptBarIcon({ kind: 'tool', tool: 'line' }, <Stock />)}</>)
    expect(tool.container.querySelector('.lucide')).toBeNull()
    expect(tool.container.querySelector('.kit-icon')?.getAttribute('data-icon')).toBe(ribbonToolIcon('line'))
    cleanup()
    const cancel = render(<>{promptBarIcon({ kind: 'cancel' }, <Stock />)}</>)
    expect(cancel.container.querySelector('.lucide')).toBeNull()
    expect(cancel.container.querySelector('.kit-glyph')?.getAttribute('data-glyph-id')).toBe('close')
    cleanup()
    const idle = render(<>{promptBarIcon({ kind: 'idle' }, <Stock />)}</>)
    expect(idle.container.querySelector('svg')).toBeNull()
  })

  it('New UI: Confirm draws the kit check glyph (its ✓ is back now that the kit has one)', () => {

    const confirm = render(<>{promptBarIcon({ kind: 'confirm' }, <Stock />)}</>)
    expect(confirm.container.querySelector('.lucide')).toBeNull()
    expect(confirm.container.querySelector('.kit-glyph')?.getAttribute('data-glyph-id')).toBe('check')
  })

  it('every tool the ribbon arms has a ribbon icon for the bar', () => {
    for (const id of ['line', 'rect-corner', 'circle-center', 'arc-3pt', 'ellipse', 'polygon', 'slot', 'trim', 'fillet', 'offset', 'mirror', 'move', 'pattern-linear', 'pattern-circular', 'smart-dimension', 'project'] as const) {
      expect(ribbonToolIcon(id), id).toBeTruthy()
    }
  })

})
