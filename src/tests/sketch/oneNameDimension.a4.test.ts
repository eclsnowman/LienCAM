// Audit A4: one name for one tool. The ribbon said "Dimension", the prompt bar
// "Smart Dimension", the old tool rail "Smart Dim." and the tool's notices
// "Smart dimension: ...". Every place now says "Dimension" (Architect YES 11-04).
import { describe, expect, it } from 'vitest'
import { SKETCH_TOOL_LABELS } from '../../lib/sketch/promptBar'
import { DIMENSION_TOOL } from '../../ui2/sketch/tools'
import { resolveMessage } from '../../notices'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('A4: the dimension tool has one name', () => {
  it('the prompt bar uses the ribbon name', () => {
    expect(resolveMessage(DIMENSION_TOOL.labelKey)).toBe('Dimension')
    expect(SKETCH_TOOL_LABELS['smart-dimension']).toBe('Dimension')
  })

  it('the old tool rail and toolbox say Dimension', () => {
    expect(resolveMessage('sketch-and-model-workbench:WorkbenchToolRail.smartDim')).toBe('Dimension')
    expect(resolveMessage('sketch-and-model-workbench:SketchToolbox.smartDim')).toBe('Dimension')
  })

  it("no notice of the tool says 'Smart dimension'", () => {
    const source = readFileSync(resolve(__dirname, '../../lib/sketch/tools/dimTool.ts'), 'utf8')
    expect(source.match(/notice: [`']Smart dimension/g)).toBeNull()
    expect(source.match(/notice: [`']Dimension: /g)?.length).toBe(6)
  })
})
