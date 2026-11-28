# Rendered look lights (V4)

Four HDRIs for the Rendered look's Light choice. "Default" is not a file: it is the private baked
studio in `renderedMaterials.ts`, unchanged.

| File | Light | Source (Poly Haven) | Licence |
|---|---|---|---|
| `studio.hdr` | Studio | Studio Small 03, https://polyhaven.com/a/studio_small_03 | CC0 1.0 |
| `shop.hdr` | Shop | Empty Warehouse 01, https://polyhaven.com/a/empty_warehouse_01 | CC0 1.0 |
| `sunset.hdr` | Sunset | Venice Sunset, https://polyhaven.com/a/venice_sunset | CC0 1.0 |
| `outdoor.hdr` | Outdoor | Rooitou Park, https://polyhaven.com/a/rooitou_park | CC0 1.0 |

Poly Haven publishes every asset under CC0 (https://polyhaven.com/license): no attribution required,
named here for provenance. The 1k originals were taken from the CC0 mirror
`pmndrs/drei-assets/hdri/<name>_1k.hdr` and box-filtered 2x2 to 512x256 RGBE (RLE), about 400 KB each.

Each light is baked once per viewport into a 256 PMREM (same size and type as Default, so no
material recompiles), kept until the viewport closes, and never baked per frame
(`renderedEnvironments.ts`, `RenderedDisplay.setEnvironment`).
