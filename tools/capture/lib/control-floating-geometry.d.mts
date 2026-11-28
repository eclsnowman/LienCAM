interface Box {
  x: number
  y: number
  right: number
  bottom: number
  width: number
  height: number
}

export function controlFloatingGeometry(): {
  scale: number
  pairs: number
  surfaces: { id: string; box: Box }[]
  collisions: { a: string; b: string; width: number; height: number }[]
  gaps: { id: string; screenPx: number; logicalPx: number; pass: boolean }[]
  topStockReadoutAbsent: boolean
  chipHeights: number[]
}
