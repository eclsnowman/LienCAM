// P10-13 (outside audit 11-25): a selection filter that lets an edge behind a face be hovered and
// picked without rotating the view. Off by default; while it is on, every edge pick in Design (no tool,
// Fillet, Chamfer, Measure, the datum tools) also finds edges a face hides, and a lit hidden edge draws
// on top so the operator can see what the click will take. A view setting for this session only.
import { create } from 'zustand'

interface PickHiddenEdgesState {
  on: boolean
  setOn(on: boolean): void
  toggle(): void
}

export const usePickHiddenEdges = create<PickHiddenEdgesState>((set) => ({
  on: false,
  setOn: (on) => set({ on }),
  toggle: () => set((s) => ({ on: !s.on })),
}))
