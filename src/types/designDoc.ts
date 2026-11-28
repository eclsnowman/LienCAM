// Design tree (11-01, the pick "Add both"): the project's Design document settings and its saved
// camera views. Both ride on the Project, so Save and Open carry them with the file.

/** The export mesh's chord tolerance tier (modelStlExport.ts MeshExportQuality). */
export type DesignMeshTolerance = 'standard' | 'fine' | 'finest'

/** Settings that belong to this document; absent fields take the defaults. */
export interface DesignSettings {
  /** The mesh tolerance a part exports at unless the Export window picks another. */
  readonly meshTolerance?: DesignMeshTolerance
  /** The material mass properties start with (a materialDensity.ts BUILTIN_MATERIALS id). */
  readonly materialId?: string
}

interface V3 { readonly x: number; readonly y: number; readonly z: number }

/** A saved camera: where it is, what it looks at, which way is up, and its lens (the Model view's
 *  own full camera state, sceneRuntime.ts DebugCameraState). */
export type SavedCamera =
  | { readonly projection: 'perspective'; readonly position: V3; readonly target: V3; readonly up: V3; readonly fov: number }
  | {
    readonly projection: 'orthographic'; readonly position: V3; readonly target: V3; readonly up: V3
    readonly left: number; readonly right: number; readonly top: number; readonly bottom: number
    readonly zoom: number; readonly near: number; readonly far: number
  }

/** One named view of a part. */
export interface NamedView {
  readonly id: string
  readonly name: string
  readonly camera: SavedCamera
}
