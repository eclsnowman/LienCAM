// WO-3295: the shipped WO-3286 icon of each operation and machine action (the Toolpath family),
// for the card header and the create commands.
const ICONS: Readonly<Record<string, string>> = {
  face: 'face', contour_2d: 'contour', pocket_2d: 'pocket', adaptive_clearing_2d: 'adaptive', drill: 'drill',
  bore: 'bore', thread_mill: 'thread', engrave: 'engrave', vcarve: 'vcarve', chamfer: 'chamfer-op',
  pattern: 'pattern-op', parallel_3d: 'parallel', waterline_3d: 'waterline', adaptive_3d: 'adaptive-3d',
  scallop_3d: 'scallop', steep_shallow_3d: 'steep', pencil_3d: 'pencil', operator_stop: 'op-stop', run_macro: 'macro',
}

export function iconOf(opType: string): string {
  return ICONS[opType] ?? `op-${opType}`
}
