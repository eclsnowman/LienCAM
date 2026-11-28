/* P11-1: the STL check before a picked file reaches the viewport's STL reader.
 *
 * The viewport reads STL with three's STLLoader, which never refuses: an empty
 * or cut-short file throws "Offset is outside the bounds of the DataView", a
 * garbage file with a huge triangle count throws "Array buffer allocation
 * failed", and a file whose corners are NaN or Infinity imports as a part with
 * a NaN bounding box. This reads the bytes the same way that loader does (same
 * binary/ASCII decision, same vertex pattern) and says in plain words why the
 * file cannot become a part. A file the loader reads correctly passes
 * unchanged; nothing here alters how a good STL imports.
 */

import { textFor } from '../../i18n'

const say = textFor('hostile-input.p11-1')
const HEADER_BYTES = 80
const COUNT_BYTES = 4
const FACE_BYTES = 50

/** STLLoader.isBinary: an exact binary length, or no "solid" in the first bytes. */
function readsAsBinary(view: DataView): boolean {
  const faces = view.getUint32(HEADER_BYTES, true)
  if (HEADER_BYTES + COUNT_BYTES + faces * FACE_BYTES === view.byteLength) return true
  const solid = [115, 111, 108, 105, 100]
  for (let offset = 0; offset < 5; offset++) {
    if (solid.every((byte, i) => view.getUint8(offset + i) === byte)) return false
  }
  return true
}

function binaryReason(view: DataView): string | null {
  const faces = view.getUint32(HEADER_BYTES, true)
  if (faces === 0) return say('stlNoTriangles')
  const needed = HEADER_BYTES + COUNT_BYTES + faces * FACE_BYTES
  if (needed > view.byteLength) {
    return say('stlCutShort', { count: faces, bytes: view.byteLength })
  }
  for (let face = 0; face < faces; face++) {
    const start = HEADER_BYTES + COUNT_BYTES + face * FACE_BYTES + 12
    for (let k = 0; k < 9; k++) {
      if (!Number.isFinite(view.getFloat32(start + k * 4, true))) {
        return say('stlBadCorner', { number: face + 1 })
      }
    }
  }
  return null
}

function asciiReason(bytes: ArrayBuffer): string | null {
  const text = new TextDecoder().decode(bytes)
  // STLLoader reads each facet's corners with this pattern and skips a
  // corner it cannot match (then logs a malformed face and builds a broken
  // part). Every facet must have exactly three corners, each three numbers.
  const float = /[\s]+([+-]?(?:\d*)(?:\.\d*)?(?:[eE][+-]?\d+)?)/.source
  const vertex = new RegExp('^vertex' + float + float + float + '(?=\\s|$)')
  const solid = /solid([\s\S]*?)endsolid/g
  const facet = /facet([\s\S]*?)endfacet/g
  let corners = 0
  let facets = 0
  let block: RegExpExecArray | null
  while ((block = solid.exec(text)) !== null) {
    let face: RegExpExecArray | null
    facet.lastIndex = 0
    while ((face = facet.exec(block[0])) !== null) {
      facets++
      const starts = [...face[1].matchAll(/\bvertex\b/g)].map(m => m.index)
      if (starts.length !== 3) return say('stlTextBadFacet', { number: facets, corners: starts.length })
      for (const at of starts) {
        corners++
        const hit = vertex.exec(face[1].slice(at))
        if (!hit || ![hit[1], hit[2], hit[3]].every(v => Number.isFinite(parseFloat(v)))) {
          return say('stlTextBadCorner', { number: corners })
        }
      }
    }
  }
  return corners === 0 ? say('stlTextNoTriangles') : null
}

/** Why these bytes cannot become a part, or null when the STL reader can read them. */
export function stlUnreadableReason(bytes: ArrayBuffer): string | null {
  if (bytes.byteLength < HEADER_BYTES + COUNT_BYTES) {
    return bytes.byteLength === 0 ? say('stlEmpty') : say('stlTooShort', { bytes: bytes.byteLength })
  }
  const view = new DataView(bytes)
  return readsAsBinary(view) ? binaryReason(view) : asciiReason(bytes)
}
