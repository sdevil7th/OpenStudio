# NAM portability probe

The standard A1 WaveNet and mono LSTM 1×3 examples run in native C++, Node WebAssembly and dedicated workers in desktop Chromium, WebKit and Firefox. The offline Studio renderer now uses the fixed-architecture WASM module tested here. The parity harness itself never opens an audio device, user project or hosted service.

The [optimization history](../../../docs/nam-optimization-history.md) and [live monitoring index](../../../docs/nam-monitoring-runs.csv) document separate scheduling and recording trials. This probe addresses cross-runtime signal processing only.

## Reproduce

From the repository root, use the existing CMake build cache, a C++20 compiler and a writable temporary directory. Native comparison requires the existing static archive at `build/libopenstudio_namcore.a`. Use Zig 0.14.1 on PATH or via `ZIG` for WASM, and Node 26 LTS for the harness. Browser checks use the installed Playwright dependency in `frontend/` and cached headless browsers. The runner never installs dependencies or fetches models. On this Mac use the verified external disk for temporary files and caches.

```sh
# Native control
python3 -B engine/probes/nam/run.py

# Native and linked WASM in Node and both browser workers
python3 -B engine/probes/nam/run.py --wasm --browser chromium --browser webkit

# Refresh the checked-in Studio module after comparison
python3 -B engine/probes/nam/run.py --wasm --browser chromium --browser webkit --emit

# Optional compile-only checks. The freestanding one still fails.
python3 -B engine/probes/nam/run.py --compile wasm32-wasi
python3 -B engine/probes/nam/run.py --compile wasm32-freestanding
```

Omit either or both browser arguments for a narrower test. The native reference travels through a pipe. The harness reads the cached model into memory and removes temporary binaries on exit. Only the compiled WASM module is retained when --emit is passed. No model or WAV accompanies it.

## What runs

- The default A1 runner checks the exact SHA-256 of the cached `wavenet_a1_standard.nam` example. Both paths use 48 kHz because this example omits sample rate. The LSTM option uses its own pinned fixture.
- Native C++ uses the ordinary NAM loader. The linked reactor constructs the fixed standard A1 architecture using NAM's typed parameters. It accepts only 13,802 finite, bounded numeric weights. Model JSON, allocation sizes and routing never cross the WASM boundary. It bypasses the general filesystem and architecture loader. The reactor traps on exceptions, nested conditioning DSP, slimmable dispatch or invalid buffer sizes. It cannot accept arbitrary models.
- Each runtime prepares three separate instances for silence, two isolated impulses in fixed 128-frame blocks, and the same impulses in irregular 3–128-frame blocks. The 8,197-frame span ends with a partial block. Reject non-finite samples, crossed output guards, a response at or below 0.000001, or a maximum absolute difference above 0.0001 between partitions or against the native reference.
- The harness inspects the module's imported functions, supplies an empty WASI environment and no preopened directories, rejects file I/O, and checks for stable linear memory after preparation. An oversized 129-frame call must trap. Browser tests run in fresh headless contexts with service workers blocked and only local blob requests permitted.

## Work log · 27 December 2026 · macOS arm64

| Check | Outcome |
|---|---|
| Native pinned A1 example | **Pass** for mono I/O, output bounds, finite samples, impulse response and partition comparison. |
| Existing freestanding mixer toolchain | **Fail** for NAM. The standard C++ header `<algorithm>` is unavailable. |
| Zig WASI C++ | **Pass** for WaveNet object generation. A syntax-only test gave a generic file error, so the compile check creates a real object. |
| Full general-purpose NAM loader | **Fail** on this WASI toolchain. The registry requires a mutex, the slimmable implementation requires atomic shared-pointer operations and exception unwinding is unavailable. The probe links only the supported fixed path. |
| Node 24.23.0, Chromium 151.0.7922.34, WebKit 26.5 | **Pass** for WASM execution, output checks, numerical comparison with native, stable linear memory during the render and oversized-block rejection. WebKit's emulated offline mode initially rejected even an in-memory blob worker. Request interception now permits only blobs. |

**Diagnostic only.** The maximum native partition difference was 1.74 × 10⁻⁶. All three WASM runtimes measured a peak response of 0.333847, maximum partition difference of 2.34 × 10⁻⁶ and maximum native difference of 2.36 × 10⁻⁷. Selecting a 1 MiB stack reduced this fixture's prepared linear memory from 19,726,336 to 3,997,696 bytes. These figures exclude browser overhead. Stable linear memory does not establish allocation-free processing.

**Not asserted.** No AudioWorklet, Android, iPhone, iPad, physical loopback, real-time deadline, full rack, other capture or listening qualification. Next test a prepared model in an isolated AudioWorklet with allocation instrumentation and explicit deadline accounting. The original test JSON parser was removed from the reactor before connecting it to Studio.


## Offline editor integration

The original fixture-specific JSON loader was replaced with a fixed numeric interface. The updated WASM module is bounded to 16 MiB linear memory per instance. The Node, Chromium and WebKit parity probes passed again, with 2,555,904 bytes of prepared memory and maximum native error 2.36 × 10⁻⁷ for the synthetic input. These are diagnostic measurements. A second [dialog test](../../../frontend/web/process/README.md) exercises actual capture selection, worker execution and result handoff. No model, preset, or user audio is distributed.

## 28 December 2026 · Offline LSTM 1×3

The question was whether the cached NAM Core LSTM example can run in its own fixed reactor, keeping A1 monitoring isolated. The [optimization history](../../../docs/nam-optimization-history.md), [438 native trial rows](../../../docs/nam-monitoring-runs.csv) and [browser monitoring evidence](../../../frontend/web/live/nam-performance.md) identify separate native scheduling and live qualification limits. This experiment changes the offline architecture only. The existing A1 reactor binary stays unchanged. No native live probe or microphone test ran.

Use the same prerequisites as above. The additional flag selects the cached 48 kHz NAM v0.5.4 mono example, one layer, scalar input and three hidden units. The runner verifies the file hash before use, compiles NAM Core's LSTM with Zig 0.14.1 and compares it with the native C++ loader before allowing the new binary to be emitted. Chromium and WebKit checks are mandatory for an LSTM emit.

```sh
python3 -B engine/probes/nam/run.py --lstm --wasm --browser chromium --browser webkit --browser firefox --emit
python3 -B engine/probes/nam/run.py --wasm --browser chromium --browser webkit --browser firefox
node frontend/web/process/smoke.mjs
```

Only 70 finite numeric values in the range −64 to 64 cross the offline LSTM interface. The fixed layers, gate sizes and output head are compiled into the reactor. Each stereo channel uses a separate mono instance. The [offline capture parser](../../../frontend/web/process/nam.ts) verifies the model version, sample rate, config fields and dimensions. The live parser continues to accept only supported A1 captures. Unsupported files cannot silently arm monitoring. See the [clip processing guide](../../../frontend/web/process/README.md).

### Work log

- **pass** · The pinned LSTM example and A1 control passed mono, finite, bounds, response, partition and native comparison checks for 8,197 frames. The WASM runtimes accepted irregular lengths and rejected a 129-frame call. Linear memory stayed stable. The emitted 76,689-byte LSTM module has SHA-256 `691b9ecc744bf583fe5305c7891979a9ae8c9b1c13c0b42b625070869642cfb9`. No capture, weights or audio were added to the application.
- **diagnostic_only** · Node 24.23.0, Chromium 151.0.7922.34, WebKit 26.5 and Firefox 153 reported an LSTM peak response of 0.00748572, zero partition difference, maximum absolute difference from native of 1.79 × 10⁻⁷ and 1,114,112 bytes of linear memory. The A1 control measured 2.36 × 10⁻⁷ maximum native difference.
- **pass** · 61 focused unit cases, 24 browser cases, the in-memory Chromium and WebKit dialog smoke, web type checking and isolated web build. The [offline regressions](../../../frontend/web/process/lstm.test.ts) compare a synthetic recurrence and reject malformed inputs. [Browser tests](../../../frontend/web/e2e/lstm.spec.ts) verify output samples, stereo independence, project export, fingerprint relinking, Undo and Redo, dry restore and blocked live arming.
- **fail** · An initial type check caught an obsolete A1 return annotation. A subsequent one saw an unused import during concurrent editing elsewhere. The first browser run passed 23 of 24, with Chromium reloading before asynchronous Redo completed. After waiting for the committed label and verified WAV before reload, all six new cases and the complete targeted set passed. The isolated build reported a bundle-size warning.
- **not_asserted** · Tone, performance, live LSTM, real-time safety, physical mobile testing or other hidden sizes. A future shape needs its own trusted reference and matched comparison. Live support would also require allocation and timing qualification before admission. No timing gate was relaxed.

The private QA folder on the external SSD is `Developer/Builds/OpenStudio/platform-qa/editing-de9f3e7/nam`. Evidence includes `probe.log`, `a1probe.log`, `smoke.log`, `tests.log`, `e2e.log`, `retry.log`, `final-e2e.log`, `types.log` and `build.log`.
