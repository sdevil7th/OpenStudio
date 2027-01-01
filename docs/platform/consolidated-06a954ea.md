# PR 44 and the private Android build

30 December 2026 · [PR 44](https://github.com/sdevil7th/OpenStudio/pull/44) · [Checklist](editor-delivery.md#99-workflow-checklist) · [Earlier field evidence](field-cfa09f1d.md)

## Branch and CI

- [x] Pushed the nine commits in [cfa09f1d…06a954ea](https://github.com/sdevil7th/OpenStudio/compare/cfa09f1d...06a954ea) to `codex/web-mobile-platform` without force. Confirmed the open PR into `develop` points to `06a954ea891a76f072aa2e6935f726ec50604177`.
- [x] The first [automatic verification attempt](https://github.com/sdevil7th/OpenStudio/actions/runs/52755061373/attempts/1) passed 29 jobs, including Windows certification, Intel Mac diagnostics, Linux, installed Snap and all input-profile shards. GitHub [could not assign an Apple Silicon runner](https://github.com/sdevil7th/OpenStudio/actions/runs/52755061373/job/163296405840). No step ran in that job. Its dependent installed DMG check could not start. The separate diagnostic Snap dispatch was out of scope.
- [x] The [targeted retry](https://github.com/sdevil7th/OpenStudio/actions/runs/52755061373/attempts/2) passed both the [Apple Silicon build](https://github.com/sdevil7th/OpenStudio/actions/runs/52755061373/job/163320183875) and the [installed universal DMG on Intel](https://github.com/sdevil7th/OpenStudio/actions/runs/52755061373/job/163343518326). GitHub reported success on the same SHA, with **31 passed, one optional diagnostic skipped and no failures**. Rechecked the open PR into `develop` at 14:51 UTC. It was mergeable. No CI source changes, new workflow dispatch, merge or publication.

## Which APK to use

**31 December update** — Use the [newer private APK](offline-8e9ffd44.md#android-package) for comparison with the [device results](physical-886729a7.md). The hash and results below describe the 30 December build only.

The private test file is `Developer/Builds/OpenStudio/Android/06a954ea/OpenStudio-Android-pilot-06a954ea.apk` on BLR-SSD. Match its adjacent `.sha256` file before installation. Android's version code alone cannot distinguish these private builds.

```text
8b460833a37d7d1c8b3885f017f766e46b575f6176511a02e7093c3407dea8ca
```

- [x] Cleared only the four approved inactive caches. The immediate free-space change was 438 MiB. The disk remained below the 10 GiB threshold for Gradle. No further cleanup, full native rebuild, lint or emulator run.
- [x] Refreshed only the embedded editor. The prior signed Gradle APK matched [the recorded 441440fb checksum](pr-44-qualification.md). The Git tree under `apps/android`, icon input and application license were unchanged. The build used Node 26.15.1. Verified the web bundle and matched all 56 packaged editor files byte for byte. Excluded the web service worker and hosting headers as in Gradle. Kept all three notices.
- [x] The first signing attempt added three JAR metadata entries and failed the exact inventory check. Quarantined it outside the build directory. Repeated packaging with the prior v2-only signing configuration. Compared all 142 retained entries and their compression methods with the original. Verified the complete inventory, registered debug signer, Drive resources, four ABIs, 16 KiB alignment, private recording service and permission set. The staff reviewer independently matched the final signing certificate, assets, native payloads and checksum.
- [x] Ran all 20 Android host tests. These include interruption, storage errors, transfer and recovery, recording ownership, MIDI lifecycle, cloud policy and Android Back. They use host fixtures.

## Offline checks

Private evidence is under `platform-qa/consolidated-06a954ea` on BLR-SSD. Use `final/package-result` for the accepted package. The browser runs overlap. They ran in desktop Chromium. The HTTPS fixture mapped the app host to loopback and pinned an ephemeral certificate only in a disposable browser. It did not run Android WebView.

- [x] `apk-qualified` passed 97 Chromium tests served from the final signed archive, including touch editing, ranges and rendering, FX, recording recovery, Quick transfer, transport alignment, vocal controls and hardware simulations. FFmpeg independently decoded short and long WAV, AIFF, FLAC, M4A and MP4 exports at 48,001 and 1,488,137 frames respectively. All inputs were synthetic.
- [x] `pwa-recovery` passed both tests that require a web service worker. They had timed out waiting for one in the APK fixture. The browser build covered disconnected desktop overdub and interrupted recording recovery.
- [x] In the first USB simulation an unnamed Chromium project missed the repository's worklet adapter. Restoring the project name made the test pass. A separate local HTTPS fixture then loaded the worklet and mixer directly from the signed assets under the private app origin and the original Android content security policy. `https-usb` passed both repetitions of seven cases without a worklet substitution.
- [x] `https-rec3` passed seven checks with simulated Android input and file messages. Included an overdub return preserving desktop effect state, a recovered interrupted take, WAV save cancellation and retry, and refusal on missing input checks, low space, heat or route changes. On narrow phones the Quick recorder entry is in **Create & recent versions**. The fixture checks that entry instead of the hidden wide toolbar control.
- [x] `https-verified` passed all 42 packaged-origin cases, including the seven recovery cases. The initial simulated input guard responded only to dry capture. Adding the monitor response to the synthetic vocal test let the isolated, disconnected graph check pitch, silence and mute. No real input, headphones or device output were involved. The UI checks included 320 px screens, rotated screens, tablet layouts, display insets, metronome settings, FX focus, tempo decisions and mixer selection.

## One physical session, when requested

**Historical plan.** The owner later authorized the [31 December session](physical-886729a7.md). The following restrictions and results describe 30 December only.

The owner deferred the phone until last. The staff reviewer checked this plan against the recording, sync, model and private room restrictions. No APK was installed, no microphone opened and neither pilot account was used. Ask again before using the phone. Check that Studio is idle, the workspace is disposable and both accounts can stay offline before opening a project or backgrounding the app. Leave existing projects, account links, accessibility settings and volume unchanged. Stop on a signing mismatch or unexplained project change. Leave a pending recording journal intact. Verify the installed APK digest after updating. Keep screenshots out of Files and the share chooser. End any test capture, compare the final grants and fixture inventory with the starting state and remove only approved disposable files. Do not reset, uninstall or clear data.

| Priority and ID | What the phone session can check | Separate evidence still needed |
|---|---|---|
| 1 · 84 | Offline edit, reopen and local recovery. Check a queue only with a mock or a pre-existing isolated test grant. Do not connect an account. | Seven real days on both authorized accounts, phone → desktop → phone, conflicts and safe cleanup. |
| 2 · 02 | Check available inputs and channel selection. | Independent sources on a multichannel route. |
| 2 · 03 | Check monitor defaults and refusal without a verified route. | Monitored headphones and safe disconnect with explicit approval. |
| 2 · 04 | Reopen Input Settings on the same route. Confirm manual delay resets on hide, exit or route change. | Measured line-level loopback at each rate and buffer. |
| 2 · 05 | With renewed consent, briefly record, play, background Quick, stop, return and recover exactly one take. | Actual USB and Bluetooth changes, calls and permission loss. |
| 3a · 27 | Verify portrait and landscape, FX focus, visible range, adjacent icon-only clicks, BPM alignment, Quick, sheets and Back. | Keyboard, screen reader, split view and Apple coverage. |
| 3d · 53 | Check readiness and interruption with monitoring off. | Monitored vocal performance under load and audition. |
| 3d · 79 | Cancel the Files picker, retry a synthetic WAV, confirm clip count and destination choice. | Destination players, large files and interrupted sharing on other platforms. |
| 3e · 31 | Check unavailable ports and cancellation. | USB notes, disconnect and reconnection. |
| 3e · 34 | Review imported MPE expression and program zero. | Compatible receiver, zones, sustain, pressure and bends. |
| 3e · 56 | Check rack open, bypass and model relinking using approved fixtures. | Instrument path, thermal load and audition. |
| 3e · 57 | Reopen the protected desktop print and preserve the original on return. | More plug-in vendors, automation and MIDI effect returns. |
| 3e · 59 | Check that leaving MIDI discovery cannot arm clock follow. | Four physical ports, clock loss, locate and control surface feedback. |
| 4 · 60 | Check six-stem readiness. Run, cancel and restore only with authorized matching weights, adequate space and no heat warning. | Permitted BS-RoFormer weights on eligible devices, sustained memory, heat and audition. |
| 4 · 61 | Apply the same eligibility checks before twelve-stem cancellation and restore. | Noncommercial DeFormer testing under sustained load and audition. |
| 4 · 65 | Check encrypted request preparation, placement and masking of codes on exit. | Verify model availability on desktop, complete the permitted ACE-Step runtime and measure generation. |
| 4 · 73 | Check installed voice availability and cue positioning. | Translation pairs, output changes and audition. |
| 4 · 76 | Check relink, playback, seek and resume on an approved video. | Visible and audible sync under sustained device load. |
| 4 · 77 | Cancel and retry a synthetic dialogue archive before handoff. | Spoken punch, returned edits and listening at joins. |
| 5 · 94 | Check local artist files and recovery only. | Private rooms require opt-in localhost. Test independent devices and account isolation separately, then review privacy. |

No workflow changes status on the strength of a browser simulation. Physical performance, subjective quality and real-account behavior are **not_asserted**. Test timing is **diagnostic_only**. No public release, service deployment or extra CI dispatch.
