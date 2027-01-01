#!/bin/sh
set -eu
cd "$(dirname "$0")"
# Zig 0.14.1 supplies a portable Clang + wasm-ld without an SDK or sysroot.
"${ZIG:-zig}" c++ -target wasm32-freestanding -std=c++17 -O3 -nostdlib \
  -fno-exceptions -fno-rtti -fno-builtin -Wl,--no-entry -Wl,--strip-all \
  -Wl,--export=planes -Wl,--export=clear -Wl,--export=mix \
  -o ../../frontend/web/mixer.wasm mixer.cpp
chmod 644 ../../frontend/web/mixer.wasm
