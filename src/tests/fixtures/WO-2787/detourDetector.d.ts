interface Point { x: number; y: number }
interface Pass { type: string; points: Point[] }
interface Sample { points: Point[]; returnPoints?: Point[]; nextCutHead: Point[] | null }
interface Metric {
  points: number; lengthMm: number; displacementMm: number; progressRatio: number; rejoinDeg: number | null
}
export function pathLength(points: Point[]): number
export function rideSample(passes: Pass[], index: number): Sample
export function rideMetric(sample: Sample): Metric
export function isOutAndBackDetour(metric: Metric): boolean
export function detourFamilies(metrics: Metric[]): {
  routedRides: number; outAndBackDetours: number; longForwardRoutes: number; lowStretchNearReversals: number
}
export function legacyDirection(recorded: string | undefined): string | undefined
export function routedRideSamples(result: { passes: Pass[]; routedLoopbackPassIndices?: number[] }): Sample[]
