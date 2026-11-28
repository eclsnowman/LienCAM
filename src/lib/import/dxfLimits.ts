// P11-6 (WO-3513): explicit import ceilings for DXF files. Kept in its own
// module so both dxfImporter and importGeometryFile can enforce the same
// ceilings (including before reading an oversized File into memory) without
// widening module mocks on dxfImporter.

/** Maximum DXF file/text size accepted for import (25 MB). */
export const DXF_MAX_BYTES = 25 * 1024 * 1024

/** Maximum DXF entities accepted for import, including expanded INSERT instances. */
export const DXF_MAX_ENTITIES = 50_000

export type DxfLimitKind = 'size' | 'entities'

/**
 * Thrown when a DXF file exceeds LienCAM's import size or entity ceiling.
 * Always names the limit in plain words so the operator knows why it was refused.
 */
export class DxfLimitError extends Error {
  readonly limitKind: DxfLimitKind
  readonly actual: number
  readonly limit: number

  constructor(limitKind: DxfLimitKind, actual: number, limit: number) {
    const message = limitKind === 'size'
      ? `DXF file is too large (${(Math.ceil((actual / (1024 * 1024)) * 10) / 10).toFixed(1)} MB; limit is ${Math.round(limit / (1024 * 1024))} MB)`
      : `DXF file has too many entities (more than ${limit.toLocaleString('en-US')}; limit is ${limit.toLocaleString('en-US')} entities)`
    super(message)
    this.name = 'DxfLimitError'
    this.limitKind = limitKind
    this.actual = actual
    this.limit = limit
  }
}

export function assertDxfSizeWithinLimit(byteOrCharLength: number, limit = DXF_MAX_BYTES): void {
  if (byteOrCharLength > limit) throw new DxfLimitError('size', byteOrCharLength, limit)
}
