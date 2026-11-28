// SPDX-License-Identifier: Apache-2.0
// 2D points and loops as the Adaptive link toolbox sees them. Structurally the same as the
// Adaptive engine's own Pt / Loop / Loops, so its polylines pass straight through.
export type Pt = { x: number; y: number }
export type Loop = Pt[]
export type Loops = Pt[][]
