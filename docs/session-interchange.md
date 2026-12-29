# Session interchange (development)

Item 26 is implemented in the unshipped working tree after
e989f7af0371e445be88fe5af112bf433fc7d640, reviewed November 13, 2026.
It provides a bounded audio AAF workflow. Complete mix fidelity and compatibility
with every AAF producer/recipient remain unqualified.

## Existing exchange paths audited first

| Path | Current implementation and boundary |
| --- | --- |
| Audio render/export | The Render dialog handles master/track/stem/selected-item output through the native renderer. Source/range, tail, sample rate, format and FX choices belong to that workflow. Use rendered stems when the receiving app needs the audible mix processing. |
| MIDI import | File > Import > MIDI… supports SMF; compatible destinations or new tracks receive imported notes/controllers. Multiple source MIDI tracks combine into a clip per file. Ordinary import does not replace project tempo. |
| MIDI export | File > Export Project MIDI… and clip context/palette single/selected MIDI exports write SMF. Current serializers handle project/visible selected content and tempo/meter. Selected clips retain relative gaps and start at zero; a blue time selection does not crop them. Articulation/expression baking exports ordinary MIDI events. |
| Native project/media handoff | Save, archives and Project Manager's collected audio copies retain OpenStudio project state and known referenced assets. Plugin binaries/opaque resources require separate transfer. |
| RPP/EDL | Preliminary internal SessionInterchange helpers and legacy bridge calls exist, but lack a supported UI/recipient qualification. Complete RPP/Pro Tools interchange is not asserted. |
| AAF | The old importSession header stub remains legacy. The new sessionInterchange bridge and SessionExchange worker implement the reviewed audio workflow below. |
| ALS, OMF and complete foreign sessions | No supported importer/exporter is claimed. |

The audit traced menu/action entries, MIDI serialization, native rendering,
ProjectMedia, the legacy helpers and the new worker before changing the inventory.

## Import and review

Open **File > Import > AAF session…**, or **Import AAF Audio Session** in Command
Palette. Choose a local AAF, then a composition if several exist. Reading and
embedded-media extraction run in an owned native worker without changing tracks.
The report lists non-audio slots and unsupported audio tracks.

Select supported lanes, map each to **New audio track** or an existing unfrozen
audio/AI destination, and explicitly relink missing local media. Add a nonnegative
timeline offset if needed. After acknowledging the compatibility report, **Import
selected audio** probes every selected file and requires its complete source
interval. Native acceptance precedes frontend publication; the complete insertion
is one Undo/Redo command. Later-step rejection rolls back prior native changes.
Failed rollback blocks further project edits until recovery/reopen. Existing
tracks, mixer/FX and unrelated clips remain; overlapping imported audio mixes on
the mapped destination. Tempo, meter and project rate are unchanged.

Supported structures are Sound sequences containing fillers and plain SourceClips,
with direct master/file-source chains. Source offsets use the referenced slot's
edit rate independently of the timeline rate. Embedded PCMDescriptor audio can
be mono/stereo, 16/24/32-bit integer at 8–192 kHz. Local file/relative locators are
supported; missing files remain relinkable. Network locators are not followed.
Compressed embedded essence, transitions, operations/effects, selectors, nested
sequences, unresolved/cyclic sources and nonzero timeline/source origins exclude
the whole affected track with an explicit report. An excluded track is never
partially imported. Import does not evaluate mix processing.

Embedded audio stays in an owned per-request app-data folder for playback,
project saving and Undo/Redo. Preview-only folders can remain there. Use Project
Manager's collected audio copy or archive before moving a project to another
computer. After replacing a project, read the AAF again in the current project.
Nothing is automatically imported or restarted.

## Export package

Open **File > Export AAF Session…**, or **Export AAF Audio Session** in Command
Palette. Select source tracks, whether to include muted clips/tracks as audible
audio, a common 44.1/48/96 kHz rate, a simple new folder name and an existing
parent. The reviewed plan captures the current audio snapshot when started.
Finish pending pitch rendering or render/glue reverse/rate/pitch transforms first.

The native worker reads the complete visible source windows, converts rates
through the existing offline converter, and writes mono PCM24 WAV media. Clip
gain, fade curves and the combined manual/crossfade gain envelope are baked.
There are **zero handles** beyond the visible interval. Timeline positions round
to the selected output sample rate and are recorded in BWF time references.
Overloaded/nonfinite samples fail export rather than silently clipping.

Stereo channels become named **[L] / [R]** mono lanes; mono material uses **[M]**.
Overlaps create additional lanes. **Assign L/R pan in the recipient**. Mixer gain,
pan, phase/width, track/input/master FX, instruments, routing, automation, MIDI,
markers/regions, tempo/meter maps and timecode are omitted. The source clip's
already-rendered audio is used; inactive takes and launcher performance are not
exported. Capture launcher audio into the arrangement first. Stereo and mix parity
remain unasserted.

The worker embeds the consolidated PCM into a real **session.aaf**. The new folder
also contains **media/*.wav** and **compatibility.json** with source clip/track/channel
mapping, sample positions, consolidation rules and omissions. The AAF can be read
without the JSON or WAV sidecar files. Transfer the whole package to retain the
report and fallback media. Source files and the active project are not rewritten.
A private staging directory publishes atomically without replacing an existing
destination. Failure/cancel before publication removes only the owned stage;
a successfully published package stays visible even if cancellation races it.

## Runtime and bounds

**Check AAF adapter** probes Python 3.10+ and the bundled MIT-licensed pyaaf2 1.7.1
at commit 08dcc3dfe823ea5781db1cb657d9c2606557fcdc. The dependency integrity manifest
is checked during CMake configuration and before use. Existing managed AI-runtime
Python or a PATH interpreter can be used. This workflow installs no Python,
pip packages or AI models. Discovery skips relative and empty PATH entries
and Windows Store aliases. On Mac and Linux, it searches for `python3` in
each colon-separated folder. The app checks versions in isolated child
processes before sending a request. An unsupported interpreter can yield
to a later one. An actual transfer failure never triggers a second transfer.
The adapter must be present in the package's scripts directory. See the
[vendor provenance](../tools/interchange_vendor/PROVENANCE.md) and
[third-party notices](../THIRD_PARTY_LICENSES.md) for licensing. Runtime files are
copied into platform package asset roots.

Run `OpenStudio --interchange-regression-headless --report <path-to-new-json>`
with FFmpeg available to test an embedded AAF export, readback, timing,
missing media, cancellation and existing destinations. The Mac Debug run
passed 25 checks with Python 3.12, including when a 3.9 interpreter came
first. A folder with spaces, a literal semicolon, a stalled candidate and
a broken command were tested separately. Missing or old-only Python and
missing or linked adapter scripts produced the expected errors. A transfer
to another DAW still requires its own test.

Each job owns a client request identity. Closing the window leaves it running;
reopen for **Recheck worker** or **Cancel worker**. Lost start/progress replies
retain ownership until native status confirms retirement. Cancellation waits for
the child process to stop. A late published package is reported as completed.
The adapter has a ten-minute processing deadline; the UI does not claim
cancellation until native status retires it. Browser-only mode cannot fabricate
native read/write success.

| Bound | Limit |
| --- | --- |
| Export source tracks / resulting mono lanes | 128 / 256 |
| Import compositions / slots | 32 / 256 |
| Audio clips | 4096 |
| Supported clip source/timeline interval | Up to 24 hours |
| Consolidated export PCM / final AAF | 768 MiB / 1 GiB |
| Extracted embedded import PCM | 2 GiB aggregate, 1 GiB per source |
| JSON request/response | 4 MiB |

Larger or structurally unsupported sessions should be consolidated in the source
app and transferred as rendered stems or smaller AAF packages. Export also checks
available disk space. Original full-file rate conversion has a 2 GiB per-source
budget; render/glue a smaller selection if that limit is reached.

## Qualification and remaining work

See [dated tests](testing.md#interchange-november-13-2026). Actual AAF fixtures and
native PCM checks establish deterministic timing, structure and transaction
behavior. Browser checks use simulated native replies. Pro Tools, Cubase, REAPER,
Live, FL Studio and other recipient applications were **not run**; no recipient
compatibility matrix is passed. Listening/mix fidelity, installed Release,
macOS/Linux packaging/runtime and native WebView interaction remain
**not_asserted**. Measurements do not establish audio parity.
MIDI/FX/automation/timecode AAF, trim handles, nested operations and full foreign
project conversion require separate scoped work. Broad performance review remains
after feature items 9–30.
