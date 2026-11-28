# Shared medial service

V-carve's ordinary and floor-core routes use this single numerical engine and
one vendored triangulator. The old `medialAxis.ts` entry is a ten-line object
adapter; its 519-line engine and duplicate 980-line vendor pair are retired.
Radius trimming and both spacing laws also come from the service. Kernel object
consumers keep `axis`, `analyse` and `graph`; there are no other live consumers.

`service.batch` accepts Float64 XY, Uint32 vertex/ring/region offsets and
per-region settings. It returns ordered XY-radius paths, offsets and flags.
Opt-in graph witnesses include all candidate edges/IDs, secondary flags, graph
vertices, corner/liveness flags and ordered adjacency. See `batch.ts` for units
and layouts. Packing/decoding perform no rounding or reordering.

The boundary borrows inputs only for its synchronous call. Every result owns
fresh buffers; later calls, validation failures and pre-cancellation cannot
invalidate them. There is no initialization, native memory, persistent handle,
disposal requirement or asynchronous continuation. Abort is checked before work
and between regions; this does not improve per-region worker cancellation.

Defaults remain at the historical baseline in `parameters.ts`; source citations
refer to main `394d042e19`. A frozen test-only legacy oracle independently checks
complete paths, radii and graphs. No second production numerical fallback is
retained. Robust orientation, insertion/tie decisions, boundary exclusion,
pruning, corner extension and point-site behavior remain unchanged.

Both parked policy alternatives remain off. A point site is data; V-carve still
owns tool/depth/recipe choice, flat clearing, links and emitted motion.

The unshipped `native/medial-graph` filtering experiment retains TS triangulation
and robust orientation. Its small absolute savings do not justify a production
backend transition on these workloads. See the port result for measurements and
remaining quality-acceptance limits; no Rust medial transition is claimed.
