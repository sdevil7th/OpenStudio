# Optional browser A1 monitoring

The [native monitoring history](../../../docs/nam-optimization-history.md) includes deadline failures even with low mean callback times. The [offline WASM control](../../../engine/probes/nam/README.md) tested sample parity. This trial asks a narrower question. Can one prepared 48 kHz mono A1 capture run in 128-frame blocks with headroom for other work, and can an AudioWorklet instantiate the same setup without main-thread globals?

The user selects their own [supported A1 capture](../process/README.md). A dedicated worker validates the bounded file and compiles only Studio's shipped reactor. It measures synthetic input from an integer generator, with 192 warm-up blocks and 2,048 measured blocks. The gate requires measurable positive durations and mean, 99th percentile and maximum times below 45%, 60% and 85% respectively of the 2.667 ms period. One measured deadline miss disqualifies the run. Silence, constant or unsafe output, timeout, abort, malformed files and processing faults cannot grant a setup. Only a pass returns the module and weights for optional monitoring. No capture goes to a server, file store or saved project.

Prepare the processor before playback. Each transport creates a fresh reactor, primes one silent block and retains fixed memory views. The caller supplies separate dry and wet arrays. A trap, changed WASM memory or output address, wrong quantum, alias, nonfinite sample or excessive output latches a failure. The caller must discard the entire failed block and mute monitoring for this take. Keep recording the dry signal. No model swaps or reset work occur in the callback.

## Local trial · 27 December 2026

From the repository root with cached dependencies, browsers and the pinned standard example already available, run the following.

    (cd frontend && npm run test:web -- web/live/nam.test.ts web/process/process.test.ts)
    node frontend/web/live/nam-probe.mjs

The headless probe uses loopback, production security headers, a muted synthetic signal and the same cached fixture hash as the offline control. It checks cancellation and bad inputs. It independently compares 64 real worklet blocks against an offline signal after identical priming, including when worker timing denies live monitoring. It cannot enable a rejected configuration in the product.

| Engine on macOS arm64 | Worker mean / p99 / max in ms | Timing gate | Compared worklet samples |
| --- | --- | --- | --- |
| Chromium 151.0.7922.34 | 0.533 / 0.685 / 0.800 | pass | 8,192 identical |
| Firefox 153 | 8.106 / 10.560 / 13.360 | fail | 8,192 identical |
| WebKit 26.5 | 0.503 / 0.620 / 0.820 | pass | 8,192 identical |

**pass** · Twelve unit checks across offline processing and monitoring. All three engines cloned and instantiated the setup and matched every sample. This includes the worklet's indirect imports. The test uses a new worker and a separate AudioWorklet instance each time.

**fail** · Firefox exceeded even the full period. Retain offline rendering there when the timing gate rejects the model. The first intercepted test page omitted worker isolation headers. With them restored, intercepted worklet delivery still failed. The test now serves every asset on a temporary loopback listener and closes it after testing.

**diagnostic_only** · Local evidence under the external QA folder `platform-qa/engine-stream` includes `nam-probe.log`, `nam-probe-{2,3,4}.log` and `nam-vitest.log`. The final timing run is number 4. The numbers measure the dedicated worker only. The worker has a separate execution environment and scheduling budget.

A separate allocation check used Node 24 and Zig 0.14.1. The linker rejected allocator wrapping. Instead, the local QA scripts `prepare.py`, `alloc.py` and `count.mjs` compiled the unstripped reactor and verified every standard WASM section against the shipped file. They inserted an increment at each named allocation and deallocation entry in a temporary copy only. The combined count was 1,062 through setup and stayed unchanged through priming and 2,240 additional blocks, with stable memory and output addresses. See `alloc.log`. No native probe reports were produced. This check cannot count allocations by the browser runtime.

**not_asserted** · Audible quality, full NAM Rack, callback deadlines under recording load, mobile hardware, battery, sustained thermal performance, external device latency and physical loopback. Retest on representative hardware with simultaneous playback, recording and UI load before making any hardware claim. Recheck allocation counts when the reactor changes. Preserve the gate on every explicit file selection.

## Short cabinet monitoring · 28 December 2026

The new trial asks whether a short mono speaker response can follow the A1 amp within the same timing budget. The [native cabinet runs](../../../docs/nam-optimization-history.md#mono-cabinet-path-and-live-requalification) show why a short run or low mean cannot establish sustained performance. Their 9,600 and 20,000 sample responses remain outside this live path. Longer or stereo responses within the [offline limits](../process/README.md) can be printed from dry audio.

Open **Input monitoring & latency**, choose a single channel and select an authorized A1 capture. Select an optional mono PCM WAV cabinet before or after the amp. The WAV must be at most 64 KiB and 1,024 samples after conversion to 48 kHz, approximately 21.3 ms. The same WAV decoder runs in the worker as for an offline print. No truncation, normalization or upload occurs. The cabinet follows the amp at 100% wet, ahead of the monitor's optional low cut and compressor.

The A1 and cabinet run through the original 192 warmup and 2,048 measured blocks together. Changing either file invalidates the test. Cancelling or failing leaves monitoring unavailable until the user retries or removes the affected selection. Removing the cabinet retests the amp. Removing the amp clears both files. Switching input routes clears the selected files and headphone confirmation. As before, monitoring requires explicit wired headphone confirmation and applies only to the next take.

Each transport prepares a new causal mono FIR with a mirrored history ring and copied coefficients. Maximum per-take cabinet storage is 12 KiB for the copied coefficients and history, excluding the transferred setup. The inner loop performs at most 131,072 multiply-adds per 128-frame block. No additional block delay, FFT, per-block array creation, dynamic resizing or live model swaps. The cabinet receives the amp's priming output so its history is consistent with the offline control. An unsafe signal mutes the monitor. The dry microphone journal, direct path and project data model stay unchanged.

### Local evidence

The loopback probe compares each chain against the independently rendered offline output, using the previously cached pinned A1 fixture and a synthetic full-length cabinet. With the cabinet, a maximum absolute sample difference of 0.000001 is allowed for direct FIR versus FFT. Without it, equality is exact. The muted comparison still runs independently when admission rejects a chain. That private diagnostic path cannot arm the user-facing monitor.

| Engine on macOS arm64 | A1 mean / p99 / max in ms | A1 + cabinet mean / p99 / max in ms | Worker gate for both | Max absolute comparison error |
| --- | --- | --- | --- | --- |
| Chromium 151.0.7922.34 | 0.643 / 1.050 / 1.260 | 0.716 / 1.015 / 1.410 | pass | 0 |
| Firefox 153 | 12.101 / 23.340 / 53.740 | 8.848 / 15.200 / 19.780 | fail | 0 |
| WebKit 26.5 | 0.553 / 0.860 / 1.380 | 0.607 / 0.920 / 1.680 | pass | 0 |

**pass** · 49,152 samples compared across two chains and three real AudioWorklet implementations. Thirty-eight Vitest cases covered live input, the recording worklet and processing. They include wraparound, maximum length, malformed files, rejected setup, cancellation, transport reset and exact transferred dry samples through mute and quantum failure. The three browser cases covered the phone input panel, blocked arming after a stereo IR or cancellation, deliberate removal and route changes. Scoped and full web TypeScript checks and an isolated web build passed.

**fail** · Firefox exceeded the timing gate on both chains. Retain the runtime gate and offline option. There is no supported browser-wide override. A full web type check during concurrent creator work reported errors in the artist and split sheet files. The final integrated type check passed.

**diagnostic_only** · Timing reflects the worker and the competing load on this Mac. Differences between individual trials do not establish relative speed. Evidence remains on the external SSD under `Developer/Builds/OpenStudio/platform-qa/continuity-5f2508b/nam/` in `probe.log`, `unit.log`, `browser.log`, `nam-type.log` and `playwright-results`. No native probe reports were produced. Reproduce with the earlier loopback command, Vitest filters `web/live web/processor.test.ts web/process` and Playwright's `nam-monitor.spec.ts`.

**not_asserted** · Real device deadlines, audio quality, sustained monitoring, mobile power usage, physical loopback and the full desktop NAM Rack. Retest with a real interface and simultaneous playback, capture and UI load before claiming those capabilities. Recheck the gate and muted comparisons when changing the model, response limit or render path.

## Output selection regression · 28 December 2026

The portable editor added explicit speaker selection where available. The pinned A1 comparison still uses an isolated, muted graph. This check verifies the two DSP paths and the decision to withhold live monitoring if timing fails. A separate [browser test](../e2e/audio-output.spec.ts) exercises simulated output selection. Neither test measures a physical output.

The earlier probe clicked once before all the checks and could wait indefinitely in the Firefox comparison. Stopped that headless instance. The [probe](nam-probe.mjs) now issues a fresh Playwright click immediately before opening each comparison context and limits each evaluation to 60 seconds, including resume and close. The benchmark and admission thresholds are unchanged. No runtime changes were made for this probe.

- **pass** · The final amp and amp plus cabinet runs matched the offline path on all 49,152 samples combined. Chromium and WebKit passed both timing gates on the final run.
- **fail** · Firefox exceeded the live threshold on both setups. Chromium also rejected both while other workloads were running. Keep the local check and offline option for each rig.
- **diagnostic_only** · Raw times in `Developer/Builds/OpenStudio/platform-qa/meter-7162cc1/final/nam.log`, `nam-quiet.log` and `nam-final.log` on the external SSD. The first log includes the manual stop of the stalled harness.
- **not_asserted** · Audible quality, sustained real-time performance and physical hardware. Repeat with a real interface, a different approved rig, or a relevant renderer or runtime change.
