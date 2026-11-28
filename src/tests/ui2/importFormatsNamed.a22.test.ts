// Review A-22 (rank 71): "Label lists every accepted type". The File menu row and the Start window's Import a part caption name each
// format the part picker accepts, so the words and the picker cannot drift apart again.
import { describe, expect, it } from 'vitest'
import { IMPORT_ACCEPT } from '../../ui2/setup/importFile'
import fileHelp from '../../i18n/locales/en/ui2-file-help.m3'
import homeStep6 from '../../i18n/locales/en/ui2-home.step6'

// .stp/.igs are the short spellings of STEP/IGES; .json is a saved part/workholding file, not a CAD format
const NAMES: Record<string, string> = { '.step': 'STEP', '.stp': 'STEP', '.iges': 'IGES', '.igs': 'IGES', '.stl': 'STL', '.obj': 'OBJ', '.dxf': 'DXF', '.svg': 'SVG' }

describe('A-22: import labels name every accepted part format', () => {
  const formats = [...new Set(IMPORT_ACCEPT.part.split(',').filter(e => e !== '.json').map(e => NAMES[e]))]
  it('knows every extension the picker takes', () => {
    expect(formats).not.toContain(undefined)
  })
  for (const [where, text] of [['File menu', fileHelp.importPart], ['Home caption', homeStep6.importAPartCap]] as const) {
    it(`${where} lists ${formats.join(', ')}`, () => {
      for (const f of formats) expect(text).toContain(f)
    })
  }
})
