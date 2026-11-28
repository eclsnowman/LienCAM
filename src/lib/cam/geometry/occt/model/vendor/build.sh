#!/usr/bin/env bash
# Rebuild the pinned OCCT sources with a native ARM/x86 Emscripten toolchain.
set -euo pipefail
cd "$(dirname "$0")"
BUILD_IMAGE="${OCCT_MODEL_BUILD_IMAGE:-liencam/occt-model-builder:emsdk-5.0.3}"
CACHE="${OCCT_MODEL_CACHE:-$(git rev-parse --show-toplevel)/.test-scratch/occt-model-emsdk-5.0.3}"
mkdir -p "$CACHE"
docker build -t "$BUILD_IMAGE" -f "$PWD/Dockerfile" "$(git rev-parse --show-toplevel)"
docker run --rm -v "$PWD:/src" -v "$CACHE:/cache" \
  -e OCCT_MODEL_JOBS="${OCCT_MODEL_JOBS:-8}" \
  -e OCCT_MODEL_UID="$(id -u)" -e OCCT_MODEL_GID="$(id -g)" \
  --entrypoint bash "$BUILD_IMAGE" -c '
    /usr/bin/python3 /src/build-inside.py
    build_status=$?
    chown -R "$OCCT_MODEL_UID:$OCCT_MODEL_GID" /cache
    chown "$OCCT_MODEL_UID:$OCCT_MODEL_GID" /src/occt-model.{js,wasm,d.ts}
    chmod 644 /src/occt-model.{js,wasm,d.ts}
    exit "$build_status"
  '
