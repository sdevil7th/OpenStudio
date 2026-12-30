#!/bin/sh
set -eu
cd "$(dirname "$0")"
out="$(mktemp -d "${TMPDIR:-/tmp}/openstudio-drum.XXXXXX")"
cleanup() {
    for file in "$out/drums.o" "$out/drums.wasm" "$out/native"; do
        if [ -f "$file" ]; then rm "$file"; fi
    done
    rmdir "$out"
}
trap cleanup EXIT
ZIG=${ZIG:-zig}
# Compile C++ separately. Only the C math library is required at link time.
"$ZIG" c++ -target wasm32-wasi -std=c++17 -O2 -fno-exceptions -fno-rtti -ffp-contract=off \
   -Iinclude -I../../../Source -Wall -Wextra -Werror -c drums.cpp -o "$out/drums.o"
"$ZIG" cc -target wasm32-wasi -O2 -mexec-model=reactor -Wl,--no-entry -Wl,--strip-all \
  -Wl,--export=restart -Wl,--export=process -Wl,--export-memory "$out/drums.o" -o "$out/drums.wasm"

"${CXX:-c++}" -std=c++17 -O2 -ffp-contract=off -Wall -Wextra -Werror \
    -DOPENSTUDIO_PROBE_NATIVE -Iinclude -I../../../Source drums.cpp -o "$out/native"
node check.mjs "$out/drums.wasm" "$out/native"
