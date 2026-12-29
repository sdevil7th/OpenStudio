# AmpliTube 5 first-export verification

## November 18 Windows candidate

The full saved guitar project produced identical cold and repeated stereo stem samples across the complete 5–13 second export. Before the correction, the 5.5–6.5 second window gained 3.1566 dB on repeat, with a peak sample difference of 0.08909 over the file. The test used the ordinary packaged store, project recall, graph synchronization and native render bridge. The original project remained unchanged.

The independent REAPER 7.19 check used the same identified VST3 component, all 17 saved exposed controls and the same 352,800 stereo input frames at 44.1 kHz. REAPER's cold and repeated output samples were identical. In an isolated copy of the OpenStudio project containing only the saved vendor insert, the candidate's cold output differed from REAPER by at most 5.96 × 10⁻⁸, with RMS error 3.47 × 10⁻⁸. This comparison used the files at their original sample positions, including the first and last 50 ms. OpenStudio's isolated cold/repeat maximum difference was 2.87 × 10⁻⁵, with RMS error 2.55 × 10⁻⁷. [Packaged baseline](../output/review/vendor-export-preparation-20261118/packaged-baseline/pcm-comparison.json) [Packaged candidate](../output/review/vendor-export-preparation-20261118/packaged-candidate/pcm-comparison.json) [Reference-host fixture](../output/review/reference-host-20261118/comparison.json)

## Cause and scoped correction

The direct SDK test restored the matching catalog identifier and actual saved insert at slot 3. It exercised offline and realtime modes with the decoded input independently of the track graph. Waiting 500 ms on the host event loop after restoring state left a 47.54 dB cold/repeat discrepancy. One silent process block before the same wait also failed. Sixteen blocks activated the saved sound but left an observable startup transient. The tested combination of restored state, 128 silent blocks and a bounded 500 ms settle matched the reference cold render after accounting for the plugin's seven samples of latency. The actual project test above includes normal host compensation.

On Windows, the offline renderer recognizes the exact AmpliTube 5 VST3 class, manufacturer and version 5.10.7 for enabled track/master inserts used by the render. After restoring the pass state it processes 128 blocks of silence at the offline block size, with empty MIDI; it allows the vendor worker 500 ms and resets the processor before writing real samples. The silent blocks do not pass through the project mixer, scheduler, meters or output writer. The project's edit cursor remained at its original position after every tested render. Each qualifying insert adds its own preparation time per render pass. `hostedSilentStartupCount` in the route report records the number of matched processors. Other vendor classes and versions retain their previous preparation.

The preparation tests the existing cancellation predicate after each block and every 5 ms during the wait. Video delivery and durable rendering supply user cancellation. The legacy audio Render dialog still disables its Cancel button during an ordinary active render. Adding user cancellation to that separate dialog remains open.

## Repeatable checks

1. Build the current Windows Release candidate and ensure the licensed AmpliTube 5.10.7 VST3 class appears in the host's catalog.
2. Run `tools/run-vendor-project-export.ps1` with an explicit saved project containing that insert and a fresh output directory. The tool renders the restored project twice, then renders a separate vendor-only copy twice.
3. Run `python tools/verify-vendor-project-export.py <output> --reference <verified-reference-cold.wav>`. The reference must contain the same input, component state, controls and window. The verifier compares decoded samples and reads the preparation count from both route reports.
4. For the direct diagnostic, use the `vendor-render-diagnostic` free-plugin regression with `OPENSTUDIO_FX_REGRESSION_PLUGIN`, `OPENSTUDIO_VENDOR_RENDER_PROJECT` and `OPENSTUDIO_VENDOR_RENDER_OUTPUT`. Optional `OPENSTUDIO_VENDOR_DIAGNOSTIC_PRIME_BLOCKS` and `OPENSTUDIO_VENDOR_DIAGNOSTIC_SETTLE_MS` affect only this diagnostic.

The Release native render/export suite passed 547 checks, and six tagged outputs passed independent metadata and PCM inspection. The measured parity applies to this installation, saved preset and source. Other plugin versions, other presets, hardware playback and subjective sound quality remain unqualified. Low-latency deadline qualification stays deferred. [Native regression report](../output/review/vendor-export-preparation-20261118/render-regression/20261118_141319_candidate/render_export_regression_result.json)
