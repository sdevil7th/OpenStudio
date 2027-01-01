# Stock drum voice portability probe

This diagnostic compiles the existing [drum articulation helper](../../../Source/BuiltInDrumArticulations.h) twice, once for the local CPU and once for WebAssembly. It exercises the same note mapping, decay and sample synthesis functions used by `OpenStudioDrumInstrument::processBlock` in [BuiltInEffects2.cpp](../../../Source/BuiltInEffects2.cpp).

Run `./run.sh` from this folder with Node.js, a native C++17 compiler and Zig 0.14.1. The script honors `CXX`, `ZIG`, `TMPDIR` and Zig's cache environment variables. Set the temporary folder and caches to the external workspace before building on a storage-constrained machine. It writes temporary build products, compares the native reference in memory and removes the build products on exit.

The probe's [private header](include/JuceHeader.h) supplies only a clamp and the two-pi constant on both targets. Desktop builds keep their real JUCE headers. The driver supplies deterministic diagnostic inputs for a single voice. The standalone WASM module must instantiate without host imports, including WASI.

## 2026-12-27 · arm64 macOS

- An initial freestanding compile lacked C++ standard headers. A command-style WASI link expected `main`. Separate C++ compilation and reactor linking provided the math library and a standalone module with no host imports.
- **Pass** — 8 comparisons of 4,096 frames across 44.1 and 48 kHz. Kick, snare and two pedal positions for a hi-hat passed the finite, bounded and non-silent checks. Unassigned input stayed silent. Invalid note, sample rate and block size were rejected.
- **Pass** — 127- and 128-frame partitions matched exactly. Native and WASM outputs differed by at most 1.2 × 10⁻⁷ per sample against a tolerance of 10⁻⁵. Module size was 16,957 bytes. The linear memory size stayed constant.
- **Not asserted** — sound quality, real-time performance, polyphony, other instrument logic, device compatibility and preset recall. This test leaves the shipping desktop and browser signal paths unchanged.
