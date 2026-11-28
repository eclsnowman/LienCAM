// LATER-26 test helper: the logical text a saved PDF or DXF carries (ActualText marks and DXF text xdata), read
// without the app's own writers.
import { unzlibSync } from 'fflate'

export function pdfTexts(bytes: Uint8Array): string[] {
  let latin = ''
  for (let i = 0; i < bytes.length; i++) latin += String.fromCharCode(bytes[i])
  const out: string[] = []
  for (const m of latin.matchAll(/stream\n/g)) {
    const end = latin.indexOf('\nendstream', m.index! + 7)
    const raw = bytes.subarray(m.index! + 7, end)
    let data: string
    try {
      data = Array.from(unzlibSync(raw), (b) => String.fromCharCode(b)).join('')
    } catch {
      data = Array.from(raw, (b) => String.fromCharCode(b)).join('')
    }
    for (const t of data.matchAll(/\/ActualText <([0-9A-Fa-f]+)>/g)) {
      out.push((t[1].match(/.{4}/g) ?? []).map((u) => String.fromCharCode(parseInt(u, 16))).join('').replace(/^\uFEFF/, ''))
    }
  }
  return out
}

export function dxfTexts(dxf: string): string[] {
  return [...dxf.matchAll(/\n1000\r?\ntext:([^\r\n]*)/g)].map((m) => m[1].replace(/\\U\+([0-9A-F]{4})/g, (_x, h: string) => String.fromCharCode(parseInt(h, 16))))
}
