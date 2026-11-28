// WO-3378: English words of the view's corner and gap readout.

const ui2CornerGap = {
  corner: 'Inside corner R{{r}}',
  cornerSharp: 'Inside corner R0',
  noCorner: 'No inside corners',
  gap: 'Gap {{w}}',
  noGap: 'No narrow gap',
  fits: 'Tools that fit: {{tools}}',
  noFit: 'No library tool fits both',
  toolLeavesCorners: 'leaves material in corners (R{{r}})',
  toolTooWide: 'too wide for the {{w}} gap',
  selectedCorner: '{{tool}} too big for R{{r}} corner',
  selectedGap: '{{tool}} too big for {{w}} gap',
}

export default ui2CornerGap

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-corner-gap.wo3378': typeof ui2CornerGap
  }
}
