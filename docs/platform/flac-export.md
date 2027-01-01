# Lossless FLAC export on web and mobile

**Private development, 28 December 2026 · `acadfd5`**. The [portable render controls](render-parity.md) can save FLAC locally. This adds no hosted encoder, dependency download, cloud account or storage bill.

1. Open **Export → Render settings**. Choose a source and, for a master or track export, check the interval. A selected clip, loop or punch can preselect a shorter interval. Choose **Entire session** for the full arrangement.
2. Choose **Audio format → FLAC · lossless PCM**. Set 32, 44.1, 48, 88.2 or 96 kHz, mono or stereo, and 16-bit or 24-bit PCM. Switching from 32-bit float WAV selects 24-bit. The original project rate and audio stay unchanged.
3. Choose peak normalization and dither if desired. The size shown for FLAC is an upper bound. Select **Render mix · FLAC**, **Range mix · FLAC**, **Render selection · FLAC** or the appropriate ZIP action. Track, region and matrix exports include one numbered FLAC per item.
4. **Output presets** saves the codec and encoding choices on this device. Existing presets stay WAV. The quick stereo mix, group shortcuts and editable project audio keep their WAV formats.

Lossless refers to the integer PCM passed to the encoder. Changing the sample rate, downmixing, normalization, clipping and dither happen first. Dither can make two exports differ. For floating-point headroom above full scale, choose **WAV → 32-bit float**. For future edits use **Editable project · ZIP**. An exported FLAC contains audio only. Large FLAC import and editable backup media formats are outside this change.

## Implementation

The [writer](../../frontend/web/render/write.ts) passes the same PCM pages used by WAV to the [local FLAC encoder](../../frontend/web/render/flac.ts). It implements fixed 4,096-sample frames with constant, verbatim and fixed predictors of order 0–2, one Rice partition per predictive subframe and independent channels. The encoder checks the prospective bit count and uses verbatim whenever prediction would enlarge the subframe. A short last block carries the exact final frame count. The worker keeps one block, reusable scratch and a 128 KiB output packet. The finished Blob and ZIP still consume storage and other resources.

Each header and frame includes the corresponding CRC. The STREAMINFO sample count is populated. Unknown frame byte sizes and the optional PCM MD5 are zero as provided in [RFC 9639, sections 8.2 and 9](https://www.rfc-editor.org/rfc/rfc9639.html#section-8.2). The archive writer also records each entry's actual byte length and CRC-32. The 1 GiB admission limit uses the maximum possible size, so a highly compressible oversize batch can still require a shorter selection.

## Work log and evidence

- **pass** · Portable TypeScript and an isolated Vite build with the existing chunk-size warning. 57 unit tests across seven suites covered [FLAC](../../frontend/web/render/flac.test.ts), WAV, streaming, Android host and archive paths. Tests cover bitwise CRC checks, incomplete input, packet size, worst-case files, selected spans, normalization, dither, preset isolation, matrix and batch offsets.
- **pass** · The CPU-only [reference check](../../frontend/web/render/flac-check.mjs) compared 260 synthetic outputs to their source PCM byte for byte through FFmpeg 9.1 and required an intentionally damaged frame to fail decoding. A separate 30-minute 96 kHz 24-bit stereo stream sent 172,800,000 frames through the encoder and FFmpeg using pipes. The decoded 1,036,800,000 bytes matched the input SHA-256. The largest of 7,911 packets was 127,872 bytes. This measures the codec path alone.
- **pass** · 21 [render](../../frontend/web/e2e/render.spec.ts) and [FLAC browser checks](../../frontend/web/e2e/flac-export.spec.ts) in Chromium, Firefox and WebKit. They include independent Web Audio decoding at phone and tablet widths, a 24-bit 44.1 kHz normalized range, a mono selection, ZIP CRCs and playback data, preset recall, WAV defaults and desktop transfer. The first batch test expected a full-session filename while selected bounds were active. Choosing **Entire session** explicitly corrected the test.
- **diagnostic_only** · Compression ratios and synthetic sample levels. **not_asserted** · Physical device decode and save behavior, memory pressure during a full-length mobile export, audible quality or native desktop codec equivalence.

Run `node frontend/web/render/flac-check.mjs --long` with Node 26 LTS and an existing FFmpeg on PATH for the reference check. No FFmpeg is needed inside Studio. Evidence is on the external SSD under `Developer/Builds/OpenStudio/platform-qa/routing-ebfafd3/flac` in `reference.log`, `soak.log`, `units.log`, `types.log`, `build.log`, `first.log` and `e2e.log`. The private development changes did not deploy or publish anything.
