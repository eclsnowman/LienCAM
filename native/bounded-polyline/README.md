# Bounded polyline selection

This branch's production callers use one numerical module for Post's ordered
segment selection and
validation, Face's open infinite-line spans, and cyclic wall-cleanup rings.
Caller policy, arc fitting, role/feed splitting and tolerance allocation remain
in TypeScript. See the [port result](../../docs/research/rust-ports/5-bounded-polyline-result.md).

The C ABI accepts immutable packed Float64 XY owners, Uint32 vertex run offsets,
Float64 per-run tolerances, and Uint32 policies: ordered segment (0), Face
infinite-line span (1), and cyclic clamped-segment ring (2). Results contain
original global Uint32 indices, result offsets, and original-fallback flags.
Those flags preserve caller array ownership on tiny/minimum-ring fallbacks.

Scalar norms and ordered min/max come from geometry-core, shared with
boundary-query. The three policies retain their operation order, strict
thresholds, first-worst ties and distinct degeneracy thresholds. Ordered runs
retain traversal progress. Closed rings retain seam and first-farthest selection.

The adapter uploads each Post run once for selection and all original-point
line validation. Face offset loops and wall-contact rings batch independent
runs. Native owners have explicit release in finally blocks; IDs are never
reused. Tolerance/integer staging and output buffers are reused per worker instance.
XY storage belongs to its owner until release. Every allocation
can grow memory: the adapter reacquires views and copies results before reuse.
Compilation uses the shared embedded loader; there is no fallback numerical
engine, new loader or worker pool. Failed initialization can retry. Cancellation
is checked before upload and ownership publication, releasing a cancelled owner.
Synchronous calls retain the callers' existing cancellation granularity.

Build and verify from the repository root:

```sh
npm run build:native
npm run check:native
cargo test --manifest-path native/bounded-polyline/Cargo.toml --locked
node --test native/bounded-polyline/tests/policies.test.mjs
```

The test-only reference freezes the pre-port production policies at
`210eb73156`. Controls compare kept indices and binary64 deviation results over
thresholds, reversals, repeated seams, degeneracies, near ties and mixed runs.
Production adapter tests cover ownership, cancellation, initialization retry,
scratch growth and disposal. The public release manifest includes this crate.

The isolated formulation benchmark consumes production `*-inputs.json` files:

```sh
taskset -c 5 node tools/bench/bounded-polyline.mjs INPUT.json OUTPUT.json
```

Its timings include packing, upload, owner creation/release, query, memory growth
and copied outputs. Compile/instantiate time is reported separately. Generate
and quality acceptance are measured separately through the application store.
