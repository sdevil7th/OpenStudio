# Bounded file I/O for Studio

Audio imports use the RIFF reader in `wav.ts` for mono and stereo PCM at 8, 16, 24 or 32 bits and floating point at 32 or 64 bits. The reader handles legacy and WAVEFORMATEXTENSIBLE headers, skips bounded unknown chunks, checks lengths, rejects nonfinite samples and accepts 8–384 kHz. It resamples to 48 kHz with a normalized windowed-sinc table. Every output position is derived from its absolute sample number. Page boundaries leave overlapping input context for the filter.

At most 65,536 source frames plus filter context are read at a time. The result owns independent float32 channel blobs. No slice of the selected user file persists in the session. RF64 and compressed formats are outside this PCM reader. The host's separate size-limited fallback can handle some other codecs.

ZIP projects use the same narrow store-only format and canonical IEEE float WAV bytes as earlier builds. `archiveAsync` writes pages and updates each CRC while encoding. `unpack` validates the directory, headers, paths, descriptor, settings and every referenced source before returning any session. For compatibility, sessions with up to 64 MiB of decoded sources reopen as channel arrays. Larger sessions use immutable blobs. `archive` remains synchronous for callers that already own only memory arrays. The export represents whole source takes, including trimmed regions. Neither the read ceiling nor these measurements describe the browser's total storage or RAM use.

## Regression evidence · 27 December 2026

Run `npm --prefix frontend run test:web -- web/archive.test.ts web/settings.test.ts web/longfiles`. The first integrated run passed 27 cases including the existing reader, cancellation, little-endian sample handling, resampling at seven rates, anti-aliasing, desktop returns and corruption.

Run `node frontend/web/longfiles/smoke.mjs` with the project's Playwright browsers. The test builds in memory, intercepts all requests, uses a synthetic 15-minute mono PCM16 ramp, trims and splits it, writes a ZIP, reopens it and compares every source sample. It fails if a Blob read exceeds 1 MiB. Chromium 151, WebKit 26.5 and Firefox 153 each verified all 43,200,000 samples from a 172,801,412-byte ZIP. Largest observed read was 262,144 bytes. These are browser file tests on macOS, not physical audio capture or subjective listening checks.
