// P7 (the owner 11-25): the hover text on a Chamfer's tip offset field when walls or floors keep it
// lower than asked. Shown only on hover or selection, never printed on the card.
const chamferTipOffset = {
  auto: 'Kept to {{value}} so the bit stays clear of {{what}}.',
  typed: 'At this tip offset the bit comes too close to {{what}}, so the cut stops short there. {{clear}} or less cuts the whole edge.',
  wall: 'the wall beside this edge',
  floor: 'the floor below this edge',
  part: 'the part',
  workholding: 'the workholding',
  stock: 'the stock beside this edge',
  and: ' and ',
} as const

export default chamferTipOffset

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'chamfer-tip-offset': typeof chamferTipOffset
  }
}
