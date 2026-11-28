# Sampled surface contours

One mutable instance per operation, compiled once per existing worker context.
The shared embedded loader creates instances; no additional worker pool exists.
`geometry-core` supplies edge-inclusive nonzero winding and ordered scaled norm.

The C ABI stages Float64 XYZ and packed ring coordinates, Uint32 ring offsets
(counting scalar coordinates), and a Uint8 contact mask. Seed/relax/index/contour
continuations consume bounded work counts. Contours return packed Float64 XYZ
plus Uint32 path offsets (also scalar counts), independently for each level.
The TypeScript policy layer retains orientation, level path sorting, allowance
shifts, depth clipping, cutter contact and linking.

Optional Float64 slot 5 supplies boundary-node distances to a continuous
subcell seed contour. An absent/nonfinite entry retains the zero seed used by
existing callers. Relaxation still uses the same XYZ edge lengths. Afterward
the policy adapter may extend signed values through supported boundary cells
for contour interpolation; exterior values never enter relaxation.

`sc_index_begin` reports -1 for bounded-storage full scanning, -2 for invalid
configuration. Index continuations report -1 for the same storage fallback,
0 while unfinished, 1 when complete. Other continuations report 0/1. The adapter
validates shape and lifecycle before invoking the trusted internal C ABI.
`sc_free` releases operation state; dropping the instance releases linear memory.
Published JS arrays are copies. Native pointers must not survive a growing call.

Build/check through `npm run build:native` / `npm run check:native`.
Production comparisons and exact-array alternative measurements are documented
in `docs/research/rust-ports/3-surface-contours-result.md`.

The benchmark runner supports `--proof-only` to compare the complete real-input
fields and ordered paths without retaining timing trials. Its receipt includes
input, harness, binary and loaded-adapter hashes.
