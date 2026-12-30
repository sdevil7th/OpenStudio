# Render settings for web and mobile

28 December 2026 · Development branch `codex/web-mobile-platform`. Compare the desktop [Render dialog](../../frontend/src/components/RenderModal.tsx), [output presets](../../frontend/src/components/RenderPresetControls.tsx) and [region matrix](../../frontend/src/components/RegionRenderMatrix.tsx) with the portable [Export session panel](../../frontend/web/RenderRange.tsx).

## Rendering a file

Use **Export → Stereo mix · WAV** for the existing quick stereo mix at 48 kHz and 16-bit PCM. For more control, open **Export → Render settings**. The same panel runs on phones, tablets and laptop browsers. Android sends the finished file to the system document picker. Browsers use a local download. Rendering uses the current project on this device and needs no account, cloud service or desktop companion.

| Source | Result |
|---|---|
| Master mix | All audible tracks over the selected interval. Choose the whole session, the active loop or punch, the bounds of the selection, a named region or custom times in seconds. A loop or punch takes precedence over clip bounds. |
| Selected clips only | One isolated mix over the interval from the first selected start to the last selected end. Gaps and relative positions stay intact. Other clips in that interval are excluded. The protected desktop print cannot be selected for this command. |
| Track stems | A ZIP of separate WAVs or FLAC files with the same start and length. Includes each unmuted track with an eligible clip in the chosen interval. |
| Region mixes | A ZIP of master mixes, one per named region wholly inside the song. Markers without an end and regions extending past the song are omitted. |
| Region render matrix | A ZIP of the chosen track and region pairs. Choose a region, check tracks, switch regions and repeat. **All in region** and **Clear region** affect only the visible row. Up to 512 pairs fit one batch, subject to size limits. |

Selecting **Selected clip bounds** in a master mix still includes overlapping audio. Choose **Selected clips only** to exclude it. Solo, mute, source trims, clip levels, ramps, phase, balance, automation, group and master settings still apply to isolated files. A muted selection can produce silence. A track with fully attenuated automation can also render silence. The export excludes audition and input monitoring. Previously printed effects are part of their saved clips.

## Formats, peak and presets

- Choose 32, 44.1, 48, 88.2 or 96 kHz. Playback and the session clock stay at 48 kHz. Higher rates do not recover bandwidth missing in a recording. Choose stereo or mono. Mono averages left and right before quantization. Time endpoints round to individual sample frames. The start is included and the end excluded.
- Choose 16-bit or 24-bit PCM for WAV or [lossless FLAC](flac-export.md). Signals above full scale clip at encoding. Optional triangular dither adds low-level random noise at this step and can make repeated exports differ. Choose 32-bit float WAV to preserve peaks above full scale without integer quantization. Reduce playback level before playing an over-full-scale file.
- **Normalize peak** scans the unclipped samples first. Enter a sample peak target from −24 to 0 dBFS. The loudest sample across all channels and all files determines one shared gain. This preserves the relative levels of stems. Summing them can still exceed the target. No loudness or intersample peak guarantee is made.
- **Output presets** stores up to 64 named settings per browser profile or Android installation. A preset remembers codec, sample rate, channels, depth, normalization target when enabled and dither. Loading one leaves bounds, selected items, tracks, matrix and project unchanged. Replacing or deleting requires confirmation. Storage refusal, a stale edit or unreadable saved settings leaves the stored data intact. Presets stay outside project ZIPs and automatic project sync.
- Render ZIPs contain flat numbered WAV or FLAC files. The numbers keep duplicate names distinct. Non-ASCII characters and unsafe punctuation become underscores. ZIPs use no compression and contain no project descriptor. Choose **Editable project · ZIP** instead for a backup.

## Queue a local render

From **Export → Render settings**, choose **Add to render queue → Queue this mix**. This saves a private copy of the current project, audio, render settings and interval. Changes to the working session cannot alter a queued mix. Return through **File → Render queue** or **Export → Render queue**. It is safe to close the editor after adding a job. Open the queue and choose **Run queue** for pending jobs or **Render job** for one. Keep the panel open during rendering.

- **Pause** or close the panel to interrupt a job. Every fully committed file is retained. **Resume** starts at the first unfinished file. A single-file mix always restarts from its beginning. There is no background rendering guarantee.
- Choose **Save result** to download a finished file or ZIP. The Android app opens its document picker. A failed or interrupted provider write may leave a partial destination. Check the downloaded file before choosing **Remove job**. The local queue copy survives a cancelled save. Removal only affects that job and leaves separately saved files and the active project alone.
- Four jobs share a 1 GiB queue limit. A pending job counts its private source audio plus the planned maximum output. A finished job counts its encoded files. When the device supplies a storage estimate, the editor also reserves 32 MiB of free space. Database overhead and operating system pressure can still interrupt a save.
- The [queue store](../../frontend/web/renderQueue/storage.ts) stages 1 MiB blocks. It commits the file and progress together, releasing the private project copy on the last file. A cancelled writer cleans its own staging. On reopening, incomplete staging over three minutes old can be reclaimed. A new writer can supersede an interrupted attempt without combining their pages.
- On resume, the [worker](../../frontend/web/renderQueue/queue.worker.ts) checks the job settings, shared normalization gain and saved files before appending. Saving also checks lengths and CRCs. Changes to the renderer can require a fresh submission. Remove damaged entries individually. The queue stays in this browser profile or installation, outside sync and editable ZIPs. Clearing app or site storage deletes it. Keep a separate project backup.

## Processing and limits

The [render plan](../../frontend/web/render/plan.ts) checks the output size before the first audio read. A 1 GiB limit applies to each submission, including headers and ZIP overhead. Files are rendered sequentially through the existing [paged mixer](../../frontend/web/stream/render.ts). A [worker](../../frontend/web/render/write.ts) encodes each page directly into Blob parts, computes CRCs incrementally for ZIPs and verifies complete sizes. A second pass rereads the immutable snapshot when normalizing. The encoded output still needs device resources. Cancelling during rendering terminates the worker. Incomplete reads abort the entire batch. No timeline changes are made.

No additional effect tail is synthesized for already printed audio. Lossy codecs, desktop preset interchange, independent secondary outputs and offline native plug-in processing remain outside this implementation. Android document picker behavior, physical device memory limits and iOS or iPadOS download handling still require device testing.

## Work log and evidence

- **28 December 2026** · Implementation `56392bb` added the worker, clip isolation, custom bounds, normalization, output depth choices and batch ZIPs. Shared the archive's ZIP and float WAV routines with the worker. Preserved the original clamp on playback and 16-bit quick output. Added local output presets, a silent selection warning and explicit replacement and deletion controls. The Studio host wiring is integrated with concurrent editor changes on this branch.
- **pass** · Web TypeScript and an isolated Vite build. The first checks caught an unused type and an ambiguous component filename on the case-insensitive volume. Renamed the component to `OutputPresets.tsx` and repeated both checks. Vite still reports a large chunk warning.
- **pass** · 152 tests across 18 files covering archive, sync, paging, clip levels, mix snapshots, [rendering](../../frontend/web/render/render.test.ts) and [output presets](../../frontend/web/render/presets.test.ts). Synthetic cases include over-unity float, normalizing without pre-clipping, shared stem gain, odd mono 24-bit padding, reimport, muted clips, stale selections, missing audio, invalid output size, ZIP offsets and independent CRC checks.
- **pass** · Nine [browser workflows](../../frontend/web/e2e/render.spec.ts) across Chromium, Firefox and WebKit. At widths of 320, 390 and 820 CSS pixels the tests covered isolated mono output, matrix and custom-range downloads and named preset recall across reload, replacement and deletion.
- **not_asserted** · Physical device behavior and subjective audio quality. All test media was synthetic. Local evidence on the external SSD is under `Developer/Builds/OpenStudio/platform-qa/parity-053d6a4/render` in `tests.log`, `build.log`, `tsc.log` and `e2e.log`. No public editor or store release, hosted render job or paid service was used.

## Sample-rate conversion

The [offline converter](../../frontend/web/render/rate.ts) reads bounded, overlapping 48 kHz windows with a 128-tap windowed sinc filter for the four extra rates. Conversion precedes peak measurement, dither and quantization. Each item starts at its own source boundary. The output has the nearest whole number of frames, with a minimum of one. Edge extension uses samples inside that interval only. ZIP estimates, odd-byte padding and CRC checks cover the actual converted payload. Default 48 kHz rendering retains its direct path. Project storage and editable backups keep the 48 kHz session clock.

The local render suite passed 17 tests including synthetic passband alignment, alias attenuation, exact selected bounds, region ZIP sizes and CRCs. The first new browser case requested a full-mix download with the selected-clip interval still active. Selecting the whole song explicitly brought all 15 cases through on Chromium, WebKit and Firefox. This is file and signal evidence. Listening quality is unassessed.
