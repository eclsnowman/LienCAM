# occt-model: custom opencascade.js build for the B-rep model kernel

## Purpose (ADR 0018 D1)

Second OCCT WASM module in the app, alongside `../../vendor/occt-fillet.*`
(the toolpath kernel). This one carries everything the B-rep MODEL side
needs: STEP import, shape healing, tessellation, topology queries
(stable subshape identity, ADR 0018 D3), surface classification
(planar/cylindrical, D5), exact planar sections, and bbox/mass
properties. Binding list: `occt-model.yml`.

Loaded lazily by `../loader.ts` (`loadOcctModel()`), only when a STEP
file is imported, in a dedicated model worker. Smoke test:
`src/tests/geometry/occt-model-smoke.test.ts` (gates A-E; supersedes the
build author's draft `sanity.node.mjs`, now removed).

## Build

```
bash build.sh
```

Needs Docker on ARM64 or x86-64. Consumers use the committed
`occt-model.{js,wasm,d.ts}`; Docker is only needed to regenerate them.

`Dockerfile` takes the OCCT 7.6.2 sources and generated bindings from the
pinned `donalffons/opencascade.js:2.0.0-beta.b5ff984` image as data, then uses
native Emscripten 5.0.3 to compile and link. Both images are pinned by digest.
The old image's Emscripten 3.1.14 executables are x86-only. No emulated
executables or old bitcode are linked into this build.

`build-inside.py` preserves WO-3047's native wasm exceptions and `-O3`,
recompiling exactly the image's 5,387 OCCT sources and the bindings named in
`occt-model.yml`. The image builds without `OCC_CONVERT_SIGNALS`, so native
exceptions need no `SUPPORT_LONGJMP`. Empty custom binding code is skipped;
the existing generated class declarations are retained. The shared reference
helper is re-emitted from `generateBindings.py` after applying
`patches/opencascade-js-embind-reference-policy.patch` (explicit pointer policy
required by Emscripten 5). Embind is included before OCCT's include-all
preamble to avoid its leaked `CONSTRUCTOR` macro. No clang regeneration of the
class declarations is needed. The committed declaration order is retained;
all declarations still come from the image's generated JSON metadata.
`STACK_SIZE=5242880` explicitly preserves Emscripten 3.1.14's 5 MiB default.
The modern 64 KiB default corrupts the heap during STEP import; the retained
reader regression catches that failure. `OCCT_MODEL_JOBS` defaults to 8.
`OCCT_MODEL_CACHE` defaults to
`.test-scratch/occt-model-emsdk-5.0.3` under this checkout. Keep caches separate
when changing compiler flags or toolchain versions.

The old `USE_ES6_IMPORT_META=0` flag is no longer needed. Emscripten 5.0.3's
ES-module bootstrap uses `import.meta.url` for its script URL and detects a
module worker through `globalThis.WorkerGlobalScope`, without depending on
`document.currentScript` or `importScripts`. The production loader supplies
`locateFile` with `new URL("./vendor/occt-model.wasm", import.meta.url)`, so Vite
rewrites the wasm URL to its emitted asset independently of the generated
script directory. The production-app Tray and fix_block_pocket imports verify
this worker route; see the committed captures and accepted JOB RESULT linked
in the [P5-1 summary](../../../../../../../.planning/P5-1.md).

P5-1 adds `NCollection_BaseMap` and `BRepTools_WireExplorer`. Production
indexing uses `TopExp.MapShapes_1` plus `FindKey(i)`; planar boundaries use
`BRepTools_WireExplorer_3(wire, face)`, reversing samples for a reversed edge.
Endpoint matching remains appropriate for picked edges and section results,
which do not carry connected wire topology.

## Artifact size

- `occt-model.wasm` (P5-1): 15260198 bytes raw / 4797441 gzip.
  SHA-256: `2c7a88a2e7285c99312eb87241495d4bbc028e8053fa366e2859636d7ae61c89`.
- Previous WO-3047 build: 15916308 bytes raw / about 4.83 MB gzip.
  Before WO-3047 (`-Os`, JS exceptions): 11593758 raw / 3880699 gzip.
- This exceeds the 10 MiB soft tripwire in docs/brep/PLAN.md Stage 0 and
  is ACCEPTED: the module lazy-loads only on STEP import, in a dedicated
  worker, so it costs nothing on app startup or for users who never
  import STEP.
- Runtime: native wasm exceptions need Chrome 95+, Firefox 100+, Safari 15.2+
  (and any current Electron/Node); the app's other OCCT module (occt-wasm)
  already uses them.

## Binding / signature gotchas (measured against this exact build)

These were hit while writing the smoke test. They will save the Stage 1
implementer real time.

1. `TopTools_IndexedMapOfShape` is usable: `NCollection_BaseMap` is bound.
   Construct `TopTools_IndexedMapOfShape_1()`, call `TopExp.MapShapes_1(shape,
   type, map)`, then `Size()` and 1-based `FindKey(i)`. Returned shape wrappers
   survive map deletion and must each be deleted. Map order matches the former
   DFS/IsSame indexing, preserving saved face/edge indices (ADR 0018 D3).
   `BRepTools_WireExplorer_3(wire, face)` visits connected, oriented edges;
   `Current()` returns an owned edge wrapper, and `Orientation()` determines
   whether geometric curve samples must be reversed.

2. No C++ default arguments anywhere (ocjs limitation). Every
   `Message_ProgressRange` parameter must be passed explicitly:
   `reader.TransferRoots(new oc.Message_ProgressRange_1())`,
   `section.Build(new oc.Message_ProgressRange_1())`, same for
   ShapeFix `Perform`. Construct, pass, `.delete()`.

3. `BRep_Tool.Triangulation(face, loc, theMeshPurpose)` has the OCCT
   7.7+ three-argument signature, but the `Poly_MeshPurpose` enum is NOT
   bound (referenced in the d.ts, never declared). Passing `undefined`
   (cast `as any` in TS) works and marshals to 0 =
   `Poly_MeshPurpose_NONE`, returning the active triangulation. If you
   need a specific purpose, bind the enum on the next rebuild.

4. Embind constructor suffixes — exact ones used here:
   - `STEPControl_Reader_1()` (no-arg)
   - `TopExp_Explorer_2(shape, toFind, toAvoid)` — `toAvoid` is
     mandatory; pass `oc.TopAbs_ShapeEnum.TopAbs_SHAPE` for "none".
   - `BRepMesh_IncrementalMesh_2(shape, linDeflection, isRelative,
     angDeflection, isInParallel)` — e.g. `(shape, 0.1, false, 0.5,
     false)`; meshing happens in the constructor, check `IsDone()`.
   - `BRepAlgoAPI_Section_5(shape, gp_Pln, performNow)` — pass `false`
     and call `Build(progressRange)` yourself, then `IsDone()`,
     `Shape()`.
   - `gp_Pnt_3(x, y, z)`, `gp_Dir_4(x, y, z)`, `gp_Pln_3(pnt, dir)`,
     `GProp_GProps_1()`, `TopLoc_Location_1()`,
     `Message_ProgressRange_1()`.

5. Static methods live on the class object with overload suffixes:
   `oc.TopExp.MapShapes_1(...)`, `oc.BRepGProp.SurfaceProperties_1(S,
   props, skipShared, useTriangulation)` (pass `false, false`),
   `oc.BRep_Tool.Triangulation(...)` (no suffix — single overload).
   Downcasts via `oc.TopoDS.Face_1(shape)` etc.

6. Enums are singleton objects: compare with `===`
   (`status === oc.IFSelect_ReturnStatus.IFSelect_RetDone`,
   `t === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder`); the numeric is at
   `.value`. Never compare to raw numbers.

7. STEP input goes through MEMFS (the module exports `FS` via
   `EXPORTED_RUNTIME_METHODS`): `oc.FS.writeFile("/part.step", bytes)`
   then `reader.ReadFile("/part.step")`. There is no
   read-from-ArrayBuffer path bound.

8. Node/ESM quirks: `occt-model.js` is an ES6 module (EXPORT_ES6). The modern
   Node bootstrap creates its own `require` with `createRequire(import.meta.url)`
   and derives its directory from that URL; it no longer needs CJS globals
   shimmed onto `globalThis`. The repo's
   `package.json` is `"type": "commonjs"`, so plain `node` cannot import
   the `.js` directly by path; vitest's transform handles it.

9. Memory discipline: every wrapper returned to JS owns a copy and needs
   `.delete()` — including `TopExp_Explorer.Current()` results (they are
   copies; they stay valid after `Next()`/explorer deletion) and the
   `gp_Pnt` returned by `GProp_GProps.CentreOfMass()`.

10. Geometry note for section sanity checks: fix_boss_taper's boss spans
    z 10..22, so a z=5 section cuts only the base block — 4 edges (the
    base rectangle), no boss circle.

Added during Stage 1 (model worker core, core.ts):

11. Poly_PolygonOnTriangulation is NOT usable: BRep_Tool.PolygonOnTriangulation_*
    signatures reference Handle_Poly_PolygonOnTriangulation, but the class is
    never declared in the d.ts and is absent from OpenCascadeInstance (same for
    TColStd_Array1OfInteger, which its Nodes() would return). Edge polylines
    therefore come from BRepAdaptor_Curve_2(edge) + GCPnts_TangentialDeflection.
    Watch the ctor arg order: GCPnts_TangentialDeflection_2(curve,
    ANGULAR_deflection, CURVATURE(linear)_deflection, minPoints, uTol, minLen)
    — angular comes FIRST, opposite of BRepMesh_IncrementalMesh_2.

12. Degenerate edges (e.g. fix_freeform's sphere pole edge) have no 3D curve;
    constructing BRepAdaptor_Curve on one aborts. Check
    oc.BRep_Tool.Degenerated(edge) first and emit the vertex point
    (TopExp.FirstVertex + BRep_Tool.Pnt) instead.

13. The d.ts types enum MEMBERS as `{}` while parameters are typed as the enum
    ALIAS (e.g. TopExp_Explorer_2 wants TopAbs_ShapeEnum but
    oc.TopAbs_ShapeEnum.TopAbs_FACE is `{}`). Runtime is fine; `tsc -p
    tsconfig.app.json` is not — cast at the call site (`as TopAbs_ShapeEnum`).
    vitest does not type-check, so this only bites in tsc/build.

14. Bnd_Box::Get/CornerMin/CornerMax include the box GAP (tolerance
    enlargement, ~1e-7 after BRepBndLib). For exact bounds use
    BRepBndLib.AddOptimal(shape, box, false, false) then box.SetGap(0) before
    reading corners — that passes a 1e-6 bbox assertion on the STEP fixtures.

15. Triangulation nodes are face-LOCAL: apply the TopLoc_Location transform
    (loc.Transformation() returns an owned gp_Trsf — delete it) via
    gp_Pnt.Transform(trsf) in place. BRepAdaptor_Curve, by contrast, already
    applies the edge location — its sampled points are world-space.

16. (WO-3047) BRepCheck_Analyzer is bound: `new oc.BRepCheck_Analyzer(shape,
    geomControls, isParallel)` (three args, no defaults), then `IsValid_2()`.
    `Result()` returns the unbound Handle_BRepCheck_Result; do not call it.

17. (WO-3047) With native wasm exceptions, a C++ exception that escapes to JS
    arrives as a `WebAssembly.Exception`, not as a bare number (the old
    emulation threw the exception's heap pointer). `catch {}` / `catch (e)`
    catch both; nothing in the app reads the thrown value's type.
