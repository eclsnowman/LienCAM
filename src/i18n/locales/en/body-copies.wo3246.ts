const bodyCopies = {
  "title": "Body copies",
  "description": "Create independent bodies in a straight row. Overlapping bodies remain separate.",
  "source": "Source body",
  "direction": "Direction",
  "axis": "Direction {{axis}}",
  "spacing": "Spacing (mm)",
  "count": "Quantity (including source)",
  "suppressed": "Suppressed slots",
  "slots": "Slot 0 is the source. List copy slots from 1, comma-separated.",
  "invalid": "Choose a body, a nonzero finite direction, positive spacing and an integer quantity of at least 2.",
  "removedMembers": "Removed body copies",
  "cardSpacing": "Spacing",
  "cardCount": "Quantity",
  "members": "Copies",
  "memberSlot": "Copy {{slot}}",
  "refused": "Body copies could not be rebuilt. Check the source body and the copy distribution."
} as const
export default bodyCopies
declare module 'i18next' { interface ResourceNamespaceMap { 'body-copies.wo3246': typeof bodyCopies } }
