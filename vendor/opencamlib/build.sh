#!/usr/bin/env bash
# Rebuild vendor/opencamlib/opencamlib-2023.1.11-liencam.3.tgz from source.
#
# Upstream: https://github.com/aewallin/opencamlib tag 2023.01.11 (commit 0091710),
# the source of the npm package @opencamlib/opencamlib@2023.1.11 (LGPL).
# Patch:    patches/opencamlib-2023.01.11-waterline-perf.patch (Waterline speed only,
#           output-identical; see patches/README.md).
# Toolchain: emsdk 3.1.29 (clang 16.0.0 947d529e, the compiler named in the shipped
#           package's wasm), Boost headers (1.83 measured; header-only use), CMake.
# Recipe:   Release, BUILD_EMSCRIPTEN_LIB=ON, USE_OPENMP=OFF, link -g3. With exactly these
#           settings the unpatched source rebuilds a factory whose JS glue is byte-identical
#           to the package's build/ocl.js apart from the embedded wasm (checked below).
#
# Usage: vendor/opencamlib/build.sh WORKDIR   (needs git, cmake, python3, npm, network)
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
work=${1:?usage: build.sh WORKDIR}
mkdir -p "$work"; cd "$work"
[ -d emsdk ] || git clone -q https://github.com/emscripten-core/emsdk.git
# emsdk's own 3.1.29 tag: newer emsdk asks for wasm-binaries.tar.xz, which 3.1.29 never had (404).
(cd emsdk && git fetch -q --tags && git checkout -q 3.1.29 && ./emsdk install 3.1.29 >/dev/null && ./emsdk activate 3.1.29 >/dev/null)
[ -d ocl ] || git clone -q https://github.com/aewallin/opencamlib.git ocl
git -C ocl checkout -q -f 2023.01.11 && git -C ocl clean -qfdx
git -C ocl apply "$repo/patches/opencamlib-2023.01.11-waterline-perf.patch"
boost_inc=${BOOST_INCLUDE:-/usr/include}
mkdir -p boost-inc && ln -sfn "$boost_inc/boost" boost-inc/boost
rm -rf build && mkdir build && cd build
source ../emsdk/emsdk_env.sh >/dev/null 2>&1
emcmake cmake -G "Unix Makefiles" -D CMAKE_BUILD_TYPE=Release -D BUILD_EMSCRIPTEN_LIB=ON \
  -D USE_OPENMP=OFF -D Boost_INCLUDE_DIR="$work/boost-inc" -D BOOST_ROOT="$work/boost-inc" \
  -D Boost_NO_SYSTEM_PATHS=ON -D CMAKE_EXE_LINKER_FLAGS=-g3 ../ocl >/dev/null
emmake make -j"$(nproc)" >/dev/null
cd "$work"
rm -rf pkg && mkdir pkg && (cd pkg && npm pack -q @opencamlib/opencamlib@2023.1.11 >/dev/null && tar xzf opencamlib-opencamlib-2023.1.11.tgz)
python3 - "$work/pkg/package" "$work/build/ocl.js" <<'PY'
import re, sys
pkg, built = sys.argv[1], sys.argv[2]
pat = re.compile(r"'data:application/octet-stream;base64,([A-Za-z0-9+/=]+)'")
old = open(f'{pkg}/build/ocl.js').read(); new = open(built).read(); browser = open(f'{pkg}/browser.js').read()
assert pat.sub('W', old) == pat.sub('W', new), 'JS glue differs from the shipped factory: wrong toolchain or flags'
ob, nb = pat.search(old).group(1), pat.search(new).group(1)
assert browser.count(ob) == 1, 'browser.js must embed the shipped wasm exactly once'
open(f'{pkg}/build/ocl.js', 'w').write(new)
open(f'{pkg}/browser.js', 'w').write(browser.replace(ob, nb))
PY
python3 - "$work/pkg/package/package.json" <<'PY'
import json, sys
p = sys.argv[1]; d = json.load(open(p))
d['version'] = '2023.1.11-liencam.3'
d['description'] = d['description'] + ' (LienCAM build: patches/opencamlib-2023.01.11-waterline-perf.patch)'
open(p, 'w').write(json.dumps(d, indent=2) + '\n')
PY
(cd pkg && tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2023-01-11 00:00Z' -czf "$repo/vendor/opencamlib/opencamlib-2023.1.11-liencam.3.tgz" package)
sha256sum "$repo/vendor/opencamlib/opencamlib-2023.1.11-liencam.3.tgz"
