# Resident cone stock

Only V-carve cone fields in the production link runtime use this kernel by
default. Other cone consumers keep TS because their production measurements
did not clear the improvement threshold on both fixtures. BENCH_CONE=wasm
forces the candidate for measurement; it never moves flat/ball fields native. Each field
gets one instance of the cached embedded module. Initialization allocates the
Float32 tops and bottoms before any JS views escape. All writers (including
TS flat/ball removal), native cone sweeps and snapshots see that same storage.
There are no per-move stock uploads, mirrors, handle registries or finalizers.
Queries pass scalar Float64 motion/profile metadata and read two Float64 results.
The instance never allocates or grows memory after initialization. Another
field cannot detach its views. Cancellation releases the worker normally;
there are no asynchronous initialization continuations or external resources.

The finite scaled/compensated norm, exact sloping envelope, tip-flat corners,
first-worst-top ordering, optional maximum-top bound and bottom clamp follow
the cone control from the Port 2 experiment. Tangents stay in JS metadata.
Ordinary fields and failed native initialization retain the TS oracle. Flat
and ball fields never instantiate this module. Quality replay deliberately
uses the ordinary field to remain an independent numerical check.

`npm run build:native` builds all shipped modules through `native/build.mjs`.
`npm run check:native` rebuilds with pinned toolchains and checks committed
embedded bytes; the focused CI gate runs it. Existing per-crate commands
remain compatibility aliases. Run this crate's tests with `cargo test --locked`
from this directory. Production acceptance and timing evidence belong in
`docs/research/rust-ports/2-stock-envelope-cone-result.md`.
