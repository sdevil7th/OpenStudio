# Streaming the Studio mix

The audio worklet owns a bounded queue of stereo pages. A worker reads the referenced source ranges and returns consecutive pages with absolute starting frames. During ordinary playback, [channel pages](channelPages.ts) apply clip edits and retain every channel, including muted tracks. [LiveMix](liveMix.ts) applies routing, phase, faders, balance, both envelopes, master and mono at playback time. This lets the musician unmute and solo without waiting for new pages. Capture still uses a premixed stereo stream. A seek or restart creates a fresh queue. The transport stops before an incomplete quantum if a storage error, timing gap or delivery failure prevents a complete read.

During [clock following](../../../docs/platform/hardware-routing.md#follow-an-external-clock), [PitchStream](../hardware/stretch.ts) reads the source monotonically into a circular buffer and aligns overlapping frames across all output pairs. The click runs separately on the same project cursor. [Clocked microphone capture](../hardware/captureTiming.ts) keeps one cumulative project-frame count per 128 input samples and one for a short final interval. The PCM and marks share a journal entry. Sealing and crash recovery use the same conversion with one raw block of lookahead. The project keeps the conformed media after the journal is removed.

## Bounds

- One page holds 16,384 frames per channel at 48 kHz. The worklet receives three pages before startup if enough backing audio remains. The six-page credit limit allows 786,432 bytes of queued stereo float audio per channel. The recording path has a single stereo image. The live path over 32 tracks has at most 24 MiB of queued channel payload. The default first-channel views share the underlying buffers. The initial structured clone, in-progress worker mix, engine buffers and application state are separate costs.
- At most one mixed page is being prepared. A valid 16-track arrangement needs at most 2 MiB of newly decoded stereo input per page, plus metadata and read bookkeeping. Groups of eight spans limit concurrent reads. Identical source regions share decoded data inside a page. In-memory short sources have their own session budget and can be structured-cloned to the worker.
- Ordinary playback covers the song including muted material. Recording can stop requesting pages after the last audible backing clip. The worklet emits silence after this position if a recording continues. Microphone capture and click generation stay separate from playback data.
- WAV export uses the same page mixer and includes complete project duration, even when the last track is muted. Immutable Blob parts hold the encoded output. The default is stereo PCM16. See [render options](../../../docs/platform/render-parity.md) for alternative formats. Browser Blob storage, spill-to-disk behavior and the encoded payload itself remain additional costs. Allocating the final output can still fail under device pressure.

## Verification

From the application checkout, run `npm --prefix frontend run test:web -- web/stream` and `node frontend/web/stream/probe.mjs` with installed Playwright browsers and enough temporary space. The integration check also accepts a subset such as `chromium webkit`. It creates a disposable profile per browser and serves the worker and worklet only on loopback.

The check stores a synthetic 15-minute mono source in IndexedDB, reads sixteen distinct offsets, tests queue depth, mid-export cancellation and seeks, renders a short section in a muted AudioWorklet and compares all 43,200,000 frames of the full WAV to an independent expected signal. This exercise measures neither hardware timing nor subjective audio quality. Use the separate microphone soak for uninterrupted capture evidence.

## 2026-12-27 test notes

The initial WebKit ephemeral profile rejected all tested IndexedDB Blob writes, including 64 KiB. The persistent profile accepted raw, composite and sliced Blobs through 172.8 MB. The first persistent WebKit run verified the PCM but its request check misclassified same-origin Blob reads as outside traffic. The test now checks parsed origin for every request. Private browsing support must be evaluated separately. The test never requires a model, server account, microphone or network connection outside loopback.

All eight focused tests passed. The final persistent Chromium, Firefox and WebKit probes passed all 2,637 export pages and 172,800,044 output bytes each. Observed render times were 7.943, 15.635 and 16.393 seconds respectively on the QA host. These are diagnostic only. The source was shared between tracks with distinct offsets, so the test does not establish the same behavior on sixteen separate recordings or restricted mobile devices.
