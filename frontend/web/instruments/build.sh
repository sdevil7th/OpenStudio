#!/bin/sh
set -eu
cd "$(dirname "$0")"
out="$(mktemp -d "${TMPDIR:-/tmp}/openstudio-voice.XXXXXX")"
trap 'rm -f "$out/voices.o" "$out/voices.wasm"; rmdir "$out"' EXIT
ZIG=${ZIG:-zig}
# Static voice shim is private to this freestanding kernel.
"$ZIG" c++ -target wasm32-wasi -std=c++17 -O2 -fno-exceptions -fno-rtti -ffp-contract=off \
  -Isynth -I../../../Source -Wall -Wextra -Werror \
  -c voices.cpp -o "$out/voices.o"
# This isolated kernel uses shallow math calls and an independent page arena.
# Avoid reserving the default 16 MiB stack for each preview and render worker.
"$ZIG" cc -target wasm32-wasi -O2 -mexec-model=reactor -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=131072 \
  -Wl,--export=perNote -Wl,--export=render -Wl,--export=synthData -Wl,--export=synthNote -Wl,--export=matrixNote -Wl,--export=kitHit -Wl,--export=acousticNote -Wl,--export-memory "$out/voices.o" -o "$out/voices.wasm"
cp "$out/voices.wasm" voices.wasm
chmod 644 voices.wasm
