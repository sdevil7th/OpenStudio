# Export delivery review — November 13, 2026

Item 7 reviews the development working tree after app commit
`e989f7af0371e445be88fe5af112bf433fc7d640`. These changes are not a release
qualification. The [cross-item follow-up](items-1-8-follow-up-review.md) records
later corrections; unresolved vendor and delivery work remains below.

## Named output presets — November 14, 2026

The render dialog now saves, recalls, reapplies, explicitly replaces and deletes
named output presets in the local app/browser profile. A bounded versioned
library retains only encoding/processing settings: format, rate, precision,
channels, codec quality, normalization, tail, dither mode and secondary output.
It never applies saved source selections, paths or time ranges. Invalid/future
libraries are retained rather than silently replaced; reset is explicit and
storage failures do not report success. Names are bounded to 80 characters and
the library to 64 entries. This adds no native codec or metadata capabilities.

Focused persistence/export checks and browser save/recall/replacement/deletion,
corrupt-library recovery and responsive/focus checks are recorded in [Testing](testing.md).

## Existing behavior checked first

Selected audio-item filtering, master/stem/region/razor planning, output-rate
conversion, secondary renders, integer precision/dither and staged output
publication already exist. The native export fixture exercises source/routing,
tail length, format/conversion and cleanup behavior, including preserving an
existing destination when a render fails. This work retains those paths.

## Changes

- Queue entries copy their settings and remember the originating document.
  One frontend batch owns manual/queued rendering across the gaps between native
  files. Removed pending jobs are skipped; replacement of the project stops the
  remaining outputs and post-render import. An already-running native file may
  still finish; this is not mid-file cancellation.
- Filename expansion replaces invalid path characters, handles reserved Windows
  names and prevents directory traversal through names. Unique output paths are
  reserved across primary/secondary files in one queue run. This does not add a
  new policy for existing files on disk. Successful queued paths remain visible
  as a saved-file count if a later output fails.
- CLAP finite tails now use the prepared sample rate. The host advertises tail
  and latency notifications; audio-thread notifications only set flags. Control
  polling refreshes cached tails and activation/restart latency. Incomplete tail
  extensions safely report zero. Offline processing defers restart/timing
  publication until restoration.
- Hosted timing notices refresh track compensation and realtime tail budgets.
  Master/monitor bypass storage is replaced on the control thread when latency
  grows, retaining the prior published storage for readers. No new callback
  allocation or SDK tail query is introduced by these notification handlers.
- Native export rejects nonfinite times, sample rates and tail lengths before
  converting them to sample counts or replacing output files.

The CLAP contracts come from the official
[tail extension](https://github.com/free-audio/clap/blob/main/include/clap/ext/tail.h)
and [latency extension](https://github.com/free-audio/clap/blob/main/include/clap/ext/latency.h).
Infinite tails remain explicit through track/master aggregation. With **Tail**
enabled, finite declarations extend the requested duration when longer; an
infinite declaration uses the user's finite requested tail rather than an
unbounded render. Tail length is planned before processing: an automated effect
that later develops a longer tail still needs an adequate explicit duration.

## Qualification and remaining work

See [dated evidence](testing.md#export-delivery-queue-and-plugin-timing-november-13-2026)
for configurations, counts and limitations. Synthetic CLAP fixtures exercise
notifications, rate changes, infinite/missing tails and export aggregation;
they do not establish compatibility with every third-party plugin.

The November 13 session-only/live-graph queue described above is superseded by the
November 16 [bounded durable queue](durable-render-queues.md). It captures immutable
project/FX state and known media, validates dependencies, restores a stopped offline
graph, journals progress and offers explicit retry/cancel. Its primary/secondary
encodings share one float master. The **manual Render dialog** still renders its
secondary output separately. Vendor cold/repeated-render parity remains open.

Direct audio export checks the destination against the playback snapshot
before rendering and again before publication. This includes inactive
tracks, missing clip paths and the original file behind pitch correction.
It cannot identify every sample held internally by a vendor plug-in or
used by a closed project. POSIX publication uses a same-directory rename
and stops on failure. The queue separately reserves output folders and
filenames, checks for redirects and retains unrelated files on cleanup.

**November 16 metadata slice (development):** the Render dialog now offers
explicit opt-in embedding and project-saved fields. WAV/MP3 write title, artist,
album, genre, year, comment and ISRC; Ogg omits ISRC. FLAC/AIFF/RAW omit tags with
visible guidance. Primary/secondary outputs filter independently and queue jobs
copy metadata at enqueue time. Legacy text stays disabled until opted in.
Frontend and native allowlists/limits reject invalid data before destination
publication. RIFF INFO/AXML, Vorbis comments and ID3 are independently parsed,
and tagged/untagged decoded audio is compared. The pinned JUCE Vorbis reader
does not decode Unicode comments correctly, and its WAV INFO allowlist cannot
traverse FFmpeg's IGNR chunk; these readers are not the Unicode/converted-WAV
oracle. The headless wrapper requires the independent parser checks as well.
See [manual](USER_MANUAL.md#128-metadata) and
[dated verification](testing.md#bounded-distortion-and-export-metadata-november-16-2026).
Artwork, track numbers, BWF delivery metadata and installed cross-platform
encoding are outside this completed bounded slice.

The November 18 Windows compatibility correction for AmpliTube 5.10.7 passed
the saved guitar project's cold/repeat stem test. The vendor-only version of
that project also matched the independent REAPER render. See the
[vendor export verification](amplitube-export-verification.md) for the measured
scope, render preparation and remaining limitations. Codec
fixture results do not prove subjective quality, every installed encoder or
cross-platform delivery. Physical devices, native WebView, vendor editors,
installer behavior and listening are **not_asserted**. Historical waveform
comparisons remain **diagnostic_only**. No sound-quality claim or new release
approval follows from this review.

## Standard audio render cancellation, November 18

The **Render to File** dialog now passes a separate cancellation identity for
each output. The native renderer checks cancellation during preparation and
processing. At final publication, an atomic transition decides whether to
cancel or commit the file. A cancelled job releases the staging file and
preserves any previous audio and route report. If a publish has already begun,
the dialog includes that file in its completed count and skips remaining
renders and automatic project import. The dialog waits for the native worker
before offering another render. [Packaged and native checks](testing.md#standard-audio-render-cancellation-november-18-2026)
