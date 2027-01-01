#!/bin/sh
set -eu
cd "$(dirname "$0")"
out="$(mktemp -d "${TMPDIR:-/tmp}/openstudio-pitch.XXXXXX")"
trap 'rm -f "$out/pitch.o" "$out/pitch.wasm"; rmdir "$out"' EXIT
ZIG=${ZIG:-zig}
"$ZIG" c++ -target wasm32-wasi -std=c++17 -msimd128 -O3 -fno-exceptions -fno-rtti \
  -ffp-contract=off -Wall -Wextra -Werror -c pitch.cpp -o "$out/pitch.o"
"$ZIG" cc -target wasm32-wasi -O3 -msimd128 -mexec-model=reactor -Wl,--no-entry -Wl,--strip-all \
  -Wl,--export=modelData -Wl,--export=waveform -Wl,--export=notes -Wl,--export=onsets \
  -Wl,--export=infer -Wl,--export=prepare -Wl,--export-memory "$out/pitch.o" -o "$out/pitch.wasm"
cp "$out/pitch.wasm" pitch.wasm
chmod 644 pitch.wasm
