// P11-6 (WO-3513): shared R2000 (AC1015) DXF scaffolding so every LienCAM DXF
// exporter (sketch, nest sheet, toolpath) writes a complete document that opens
// cleanly in strict DXF readers: HEADER with $ACADVER/$DWGCODEPAGE/$INSUNITS/
// $HANDSEED, full TABLES (VPORT, LTYPE, LAYER including layer 0, STYLE, VIEW,
// UCS, APPID, DIMSTYLE, BLOCK_RECORD), BLOCKS (*Model_Space, *Paper_Space),
// ENTITIES owned by *Model_Space, OBJECTS root DICTIONARY, and EOF.

/** Handle of the *Model_Space BLOCK_RECORD (owner handle 330 for all model-space entities). */
export const MODEL_SPACE_BLOCK_RECORD = '1F'

/** First handle available to callers for ENTITIES records (handles 1..1F are reserved). */
export const FIRST_ENTITY_HANDLE = 0x20

export interface DxfLayerSpec {
  readonly name: string
  readonly color: number
  readonly ltype?: string
}

export interface AssembleR2000DxfOptions {
  /** Layers beyond mandatory layer '0'. Duplicate '0' entries are ignored. */
  readonly layers?: readonly DxfLayerSpec[]
  /** Already-formatted ENTITIES body (code/value lines, with or without trailing newline). */
  readonly entities: string
  /** Next unused numeric handle after all caller-allocated entity handles (>= FIRST_ENTITY_HANDLE). */
  readonly nextHandle: number
  /** Line ending ('\r\n' or '\n'). Defaults to '\r\n'. */
  readonly eol?: '\r\n' | '\n'
  /** Drawing units ($INSUNITS). Defaults to 4 (millimetres). */
  readonly insUnits?: number
  /** Whether to include $MEASUREMENT = 1 (metric). Defaults to true. */
  readonly measurement?: boolean
}

/** Escape control characters and non-ASCII bytes as DXF \U+XXXX sequences. */
export function sanitizeDxfAscii(text: string): string {
  let out = ''
  for (const ch of Array.from(text)) {
    for (let i = 0; i < ch.length; i++) {
      const c = ch.charCodeAt(i)
      out += c < 32 || c > 126 || c === 92 ? `\\U+${c.toString(16).toUpperCase().padStart(4, '0')}` : ch[i]
    }
  }
  return out
}

export function assembleR2000Dxf(opts: AssembleR2000DxfOptions): string {
  const eol = opts.eol ?? '\r\n'
  const insUnits = opts.insUnits ?? 4
  const measurement = opts.measurement ?? true

  // Allocate table-record and block handles above the caller's entity handles so
  // handles are guaranteed globally unique and strictly below $HANDSEED.
  let next = Math.max(FIRST_ENTITY_HANDLE, Math.floor(opts.nextHandle))
  const handle = (): string => (next++).toString(16).toUpperCase()

  const body: string[] = []
  const code = (c: number, v: string | number): void => { body.push(String(c), String(v)) }
  const sec = (name: string): void => { code(0, 'SECTION'); code(2, name) }
  const endsec = (): void => { code(0, 'ENDSEC') }
  const table = (name: string, tableHandle: string, count: number, writeBody: () => void): void => {
    code(0, 'TABLE'); code(2, name); code(5, tableHandle); code(330, '0')
    code(100, 'AcDbSymbolTable'); code(70, count)
    writeBody()
    code(0, 'ENDTAB')
  }
  const rec = (type: string, owner: string, sub: string, recHandle = handle()): void => {
    code(0, type); code(5, recHandle); code(330, owner)
    code(100, 'AcDbSymbolTableRecord'); code(100, sub)
  }

  // Deduplicate layers and always include mandatory layer '0'.
  const extraLayers: DxfLayerSpec[] = []
  const seen = new Set<string>(['0'])
  for (const l of opts.layers ?? []) {
    if (!seen.has(l.name)) {
      seen.add(l.name)
      extraLayers.push(l)
    }
  }

  sec('TABLES')
  table('VPORT', '8', 1, () => {
    rec('VPORT', '8', 'AcDbViewportTableRecord')
    code(2, '*Active'); code(70, 0)
    code(10, 0); code(20, 0); code(11, 1); code(21, 1)
    code(12, 0); code(22, 0); code(40, 100); code(41, 1)
  })
  table('LTYPE', '5', 3, () => {
    for (const [name, desc] of [['ByBlock', ''], ['ByLayer', ''], ['Continuous', 'Solid line']] as const) {
      rec('LTYPE', '5', 'AcDbLinetypeTableRecord')
      code(2, name); code(70, 0); code(3, desc); code(72, 65); code(73, 0); code(40, 0)
    }
  })
  table('LAYER', '2', 1 + extraLayers.length, () => {
    rec('LAYER', '2', 'AcDbLayerTableRecord')
    code(2, '0'); code(70, 0); code(62, 7); code(6, 'Continuous')
    for (const l of extraLayers) {
      rec('LAYER', '2', 'AcDbLayerTableRecord')
      code(2, l.name); code(70, 0); code(62, l.color); code(6, l.ltype ?? 'Continuous')
    }
  })
  table('STYLE', '3', 1, () => {
    rec('STYLE', '3', 'AcDbTextStyleTableRecord')
    code(2, 'Standard'); code(70, 0); code(40, 0); code(41, 1); code(50, 0)
    code(71, 0); code(42, 2.5); code(3, 'txt'); code(4, '')
  })
  table('VIEW', '6', 0, () => {})
  table('UCS', '7', 0, () => {})
  table('APPID', '9', 1, () => {
    rec('APPID', '9', 'AcDbRegAppTableRecord')
    code(2, 'ACAD'); code(70, 0)
  })
  table('DIMSTYLE', 'A', 0, () => {
    code(100, 'AcDbDimStyleTable')
  })
  table('BLOCK_RECORD', '1', 2, () => {
    rec('BLOCK_RECORD', '1', 'AcDbBlockTableRecord', MODEL_SPACE_BLOCK_RECORD); code(2, '*Model_Space')
    rec('BLOCK_RECORD', '1', 'AcDbBlockTableRecord', '1B'); code(2, '*Paper_Space')
  })
  endsec()

  sec('BLOCKS')
  for (const [name, record] of [['*Model_Space', MODEL_SPACE_BLOCK_RECORD], ['*Paper_Space', '1B']] as const) {
    code(0, 'BLOCK'); code(5, handle()); code(330, record); code(100, 'AcDbEntity'); code(8, '0'); code(100, 'AcDbBlockBegin')
    code(2, name); code(70, 0); code(10, 0); code(20, 0); code(30, 0); code(3, name); code(1, '')
    code(0, 'ENDBLK'); code(5, handle()); code(330, record); code(100, 'AcDbEntity'); code(8, '0'); code(100, 'AcDbBlockEnd')
  }
  endsec()

  sec('ENTITIES')
  const trimmed = opts.entities.replace(/(?:\r?\n)+$/, '')
  if (trimmed.length > 0) {
    for (const line of trimmed.split(/\r?\n/)) body.push(line)
  }
  endsec()

  sec('OBJECTS')
  code(0, 'DICTIONARY'); code(5, 'C'); code(330, '0'); code(100, 'AcDbDictionary'); code(281, 1)
  endsec()
  code(0, 'EOF')

  // HEADER built last once final $HANDSEED is known.
  const head: string[] = []
  const hcode = (c: number, v: string | number): void => { head.push(String(c), String(v)) }
  hcode(0, 'SECTION'); hcode(2, 'HEADER')
  hcode(9, '$ACADVER'); hcode(1, 'AC1015')
  hcode(9, '$DWGCODEPAGE'); hcode(3, 'ANSI_1252')
  hcode(9, '$INSUNITS'); hcode(70, insUnits)
  if (measurement) { hcode(9, '$MEASUREMENT'); hcode(70, 1) }
  hcode(9, '$HANDSEED'); hcode(5, next.toString(16).toUpperCase())
  hcode(0, 'ENDSEC')

  return [...head, ...body].join(eol) + eol
}
