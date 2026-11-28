// WO-3332: Pocket / Adaptive with the Stock boundary. Every refusal is two short
// lines: what is wrong, then what to do (the owner, 2026-10-31: "What's the problem?
// What's the solution? They don't need a dissertation.").

const words = {
  noPart: "Stock '{{stock}}' has no part in it.\nAssign a part to this stock, or set Boundary to Selected geometry.",
  partFillsStock: "Nothing to clear: the part fills the stock down to Bottom of cut.\nTo cut into the part, set Boundary to Selected geometry and pick an outline.",
  bottomAtTop: "Nothing to clear: Bottom of cut (Z {{z}}) is at the top of the stock (Z {{top}}).\nSet Bottom of cut lower, or set it back to Smart.",
  floorStockAtTop: "Nothing to clear: Bottom of cut plus Floor stock to leave reaches the top of the stock (Z {{top}}).\nLower Bottom of cut, or leave less floor stock.",
  bottomBelowStock: "Bottom of cut (Z {{z}}) is below the bottom of the stock (Z {{bottom}}).\nSet Bottom of cut to Z {{bottom}} or higher, or set it back to Smart.",
  other: "The stock around the part could not be cleared: {{reason}}\nSet Boundary to Selected geometry and pick an outline.",
  stockNote: "Clears the stock around the part, down to Bottom of cut. The part itself is never cut.",
  smart: "Smart",
  smartHint: "Smart: the part's base, never below the stock bottom. Type a Z to set your own.",
  operatorHint: "Your Bottom of cut. Smart puts it at the part's base.",
}

export default words

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'stock-boundary.wo3332': typeof words
  }
}
