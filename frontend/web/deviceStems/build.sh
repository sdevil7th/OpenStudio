#!/bin/sh
set -eu
cd "$(dirname "$0")"
out="$(mktemp -d "${TMPDIR:-/tmp}/openstudio-separator.XXXXXX")"
trap 'rm -f "$out/bs.o" "$out/bs.wasm"; rmdir "$out"' EXIT
ZIG=${ZIG:-zig}
"$ZIG" c++ -target wasm32-wasi -std=c++17 -msimd128 -O3 -fno-exceptions -fno-rtti \
  -ffp-contract=off -Wall -Wextra -Werror -c bs.cpp -o "$out/bs.o"
"$ZIG" cc -target wasm32-wasi -O3 -msimd128 -mexec-model=reactor -Wl,--no-entry -Wl,--strip-all \
  -Wl,--export=weights -Wl,--export=spectra -Wl,--export=encode -Wl,--export=axis \
  -Wl,--export=finish -Wl,--export=decode -Wl,--export-memory "$out/bs.o" -o "$out/bs.wasm"
cp "$out/bs.wasm" bs.wasm
chmod 644 bs.wasm
