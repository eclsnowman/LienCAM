// LATER-6 (the owner's 11-22 tryout: more ways to define a plane): the words of the Plane button's
// two new ways, through a point parallel to a plane and normal to an edge at a point.
const planeWays = {
  planeTwoEdges: 'Plane through two edges',
  planePointParallel: 'Plane through a point, parallel',
  planeEdgeNormal: 'Plane normal to an edge',
  typePointParallel: 'Parallel, through a point',
  typeEdgeNormal: 'Normal to an edge',
  hintPointParallel: 'Click a vertex, then choose the plane below or click a flat face.',
  hintEdgeNormal: 'Click an edge where the plane should cross it. A vertex click then moves the plane to that vertex.',
  chooseParallel: 'Plane: choose the plane to run parallel to, or click a flat face.',
  planeNotBuilt: 'Plane: that plane has not been built yet - choose another.',
  faceNotFlat: 'Plane: that face is not flat - click a flat face, or choose a plane below.',
  pointPicked: 'Point picked: now choose the plane below, or click a flat face.',
  edgePicked: '{{value1}} picked. Click a vertex to move the plane there.',
  planeNoDirection: 'Plane: that plane has no direction - pick another plane or a flat face.',
  throughPointParallelTo: 'through the point, parallel to {{value1}}',
  edgeNoDirection: 'Plane: that edge has no direction - pick a straight or round edge.',
  squareAtVertex: 'square to {{value1}}, at the vertex',
  squareWhereClicked: 'square to {{value1}}, where you clicked it',
} as const

export default planeWays

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'plane-ways.later6': typeof planeWays
  }
}
