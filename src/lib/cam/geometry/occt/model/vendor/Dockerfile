# The original build image is x86-only. Its pinned OCCT source and generated
# bindings are build inputs; all compilation runs with a native ARM/x86 toolchain.
FROM --platform=linux/amd64 donalffons/opencascade.js:2.0.0-beta.b5ff984@sha256:3069f4c2e3ab62bb82d81843bad2c0f8552ee92373208f8f655ef9bf71c0524d AS sources
FROM emscripten/emsdk:5.0.3@sha256:7b5d14203bb4ef20da6f5b71b90c8f37ec09c2776d342efff3bc989ebf1aa873
RUN apt-get update && apt-get install -y --no-install-recommends python3-yaml python3-cerberus python3-clang && rm -rf /var/lib/apt/lists/*
COPY --from=sources /occt /occt
COPY --from=sources /opencascade.js /opencascade.js
COPY --from=sources /rapidjson /rapidjson
COPY --from=sources /freetype /freetype
COPY patches/opencascade-js-embind-reference-policy.patch /builder-patches/reference-policy.patch
RUN patch -p1 -d /opencascade.js < /builder-patches/reference-policy.patch
ENV threading=single-threaded
ENTRYPOINT ["/usr/bin/python3", "/src/build-inside.py"]
