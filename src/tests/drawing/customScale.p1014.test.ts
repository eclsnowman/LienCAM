// P10-14: a typed custom drawing scale. A machinist drawing a 300 mm plate on
// Letter gets 1:5 from the automatic fit, which leaves the views small; he
// types 1:3 (a scale the standard steps skip) and expects every standard view,
// the title block and any detail view to follow it, the choice to survive a
// sheet-size change and a save, and clearing the field to go back to the fit.

import { describe, expect, it } from 'vitest'
import {
  createDrawingDocument,
  drawingScaleFits,
  parseDrawingScale,
  readDrawingRecords,
  resizeDrawingSheet,
  setDrawingScale,
  writeDrawingRecords,
  type DrawingDocument,
  type DrawingSourceBox,
} from '../../lib/drawing/document'
import { addDetailView, detailCircle } from '../../lib/drawing/annotations'
import { titleBlockValues } from '../../lib/drawing/template'
import { standardViewFrame } from '../../lib/drawing/project'
import type { JsonValue } from '../../doc/persist/stable-json'

const REV = { geometryFingerprint: 'g1', frameFingerprint: 'body-local', producerVersion: 'p' }
const PLATE: DrawingSourceBox = { min: [0, 0, 0], max: [300, 200, 12] }

function plateDrawing(): DrawingDocument {
  return createDrawingDocument({
    id: 'drawing-1',
    name: 'Drawing of Plate',
    source: { modelItemId: 'plate', documentId: 'doc', lineageId: 'F1', kind: 'model-brep', observedRevision: REV },
    frames: { front: standardViewFrame('front'), top: standardViewFrame('top'), right: standardViewFrame('right'), iso: standardViewFrame('iso') },
    box: PLATE,
    now: '2026-11-27T04:00:00.000Z',
  })
}

const standardScales = (doc: DrawingDocument): string[] =>
  doc.sheets[0].views.filter((v) => v.detail === undefined).map((v) => `${v.scale.numerator}:${v.scale.denominator}`)
const scaleField = (doc: DrawingDocument): string | undefined => titleBlockValues(doc, 'Plate').find((f) => f.key === 'scale')?.text

describe('P10-14 typed drawing scale', () => {
  it('reads the ways a machinist writes a scale, and refuses what is not one', () => {
    expect(parseDrawingScale('1:3')).toEqual({ numerator: 1, denominator: 3 })
    expect(parseDrawingScale(' 1 / 3 ')).toEqual({ numerator: 1, denominator: 3 })
    expect(parseDrawingScale('2:1')).toEqual({ numerator: 2, denominator: 1 })
    expect(parseDrawingScale('1:2.5')).toEqual({ numerator: 2, denominator: 5 })
    expect(parseDrawingScale('1:2,5')).toEqual({ numerator: 2, denominator: 5 })
    expect(parseDrawingScale('4:6')).toEqual({ numerator: 2, denominator: 3 })
    expect(parseDrawingScale('0.5')).toEqual({ numerator: 1, denominator: 2 })
    expect(parseDrawingScale('3')).toEqual({ numerator: 3, denominator: 1 })
    for (const bad of ['', 'abc', '0:1', '1:0', '-1:2', '1:3:4', '1:']) expect(parseDrawingScale(bad)).toBeNull()
  })

  it('puts every standard view and the title block at the typed scale; clearing it returns to the fit', () => {
    const doc = plateDrawing()
    expect(standardScales(doc)).toEqual(['1:5', '1:5', '1:5', '1:5'])

    const typed = setDrawingScale(doc, doc.sheets[0].id, { numerator: 1, denominator: 3 }, PLATE, '2026-11-27T04:01:00.000Z')
    expect(standardScales(typed)).toEqual(['1:3', '1:3', '1:3', '1:3'])
    expect(scaleField(typed)).toBe('1:3')
    expect(typed.editedAt).toBe('2026-11-27T04:01:00.000Z')
    // the views stay in their quarters: only the scale changed
    expect(typed.sheets[0].views.map((v) => v.sheetOriginMm)).toEqual(doc.sheets[0].views.map((v) => v.sheetOriginMm))

    const cleared = setDrawingScale(typed, typed.sheets[0].id, null, PLATE)
    expect(cleared.sheets[0].scale).toBeUndefined()
    expect(standardScales(cleared)).toEqual(['1:5', '1:5', '1:5', '1:5'])
  })

  it('keeps a detail view at its magnification of the new scale', () => {
    const doc = plateDrawing()
    const { doc: withDetail, id } = addDetailView(doc, doc.sheets[0].id, {
      parentViewId: 'view-front', centerSheetMm: [70, 140], radiusSheetMm: 8, placeSheetMm: [200, 60], magnification: { numerator: 2, denominator: 1 },
    })
    const detail = (d: DrawingDocument) => d.sheets[0].views.find((v) => v.id === id)!
    const centre = (d: DrawingDocument) => detailCircle(detail(d))!.center.map((x) => Number(x.toFixed(9)))
    expect(centre(withDetail)).toEqual([200, 60])
    const typed = setDrawingScale(withDetail, doc.sheets[0].id, { numerator: 1, denominator: 3 }, PLATE)
    expect(detail(typed).scale).toEqual({ numerator: 2, denominator: 3 })
    // the detail stays where the operator put it, through every route that relays the sheet
    expect(centre(typed)).toEqual([200, 60])
    const cleared = setDrawingScale(typed, doc.sheets[0].id, null, PLATE)
    expect(detail(cleared).scale).toEqual({ numerator: 2, denominator: 5 })
    expect(centre(cleared)).toEqual([200, 60])
    const a4 = resizeDrawingSheet(typed, doc.sheets[0].id, 'a4', PLATE)
    expect(centre(a4)).toEqual([200, 60])
    const json = JSON.parse(JSON.stringify(writeDrawingRecords({ documents: [a4], preserved: [] }))) as JsonValue
    expect(centre(readDrawingRecords(json).documents[0])).toEqual([200, 60])
  })

  it('keeps the typed scale through a sheet-size change and a save', () => {
    const doc = plateDrawing()
    const typed = setDrawingScale(doc, doc.sheets[0].id, { numerator: 1, denominator: 3 }, PLATE)
    const a4 = resizeDrawingSheet(typed, typed.sheets[0].id, 'a4', PLATE)
    expect(standardScales(a4)).toEqual(['1:3', '1:3', '1:3', '1:3'])

    const json = JSON.parse(JSON.stringify(writeDrawingRecords({ documents: [a4], preserved: [] }))) as JsonValue
    const back = readDrawingRecords(json).documents[0]
    expect(back.sheets[0].scale).toEqual({ numerator: 1, denominator: 3 })
    expect(standardScales(resizeDrawingSheet(back, back.sheets[0].id, 'letter', PLATE))).toEqual(['1:3', '1:3', '1:3', '1:3'])
  })

  it('draws a scale too big for the sheet, and says it runs past its quarter', () => {
    const doc = plateDrawing()
    const sheet = doc.sheets[0]
    expect(drawingScaleFits(sheet.views, PLATE, sheet.sizeMm, { numerator: 1, denominator: 3 })).toBe(true)
    const big = setDrawingScale(doc, sheet.id, { numerator: 1, denominator: 1 }, PLATE)
    expect(standardScales(big)).toEqual(['1:1', '1:1', '1:1', '1:1'])
    expect(drawingScaleFits(big.sheets[0].views, PLATE, sheet.sizeMm, { numerator: 1, denominator: 1 })).toBe(false)
  })
})
