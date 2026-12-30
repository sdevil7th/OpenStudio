# Recording and devices · work record

Development branch `codex/web-mobile-platform`. Local changes only. No publishing, billing, account, or desktop changes. Device checks are recorded separately by the coordinator.

## 01 and 13 · Quick recorder

- The Android native writer reports only synced PCM frames and completed disk checkpoints. Foreground status now separates the durable clock from free-space and finalization feedback. The device worker queries storage and checks finalized WAV headers outside the UI thread.
- Added interruption feedback for focus, route, background, low space, a stalled input and failed disk writes. A retained partial remains a recovery candidate. A finalized recording shows its verified duration. Recording is foreground only.
- Local pass, `apps/android/tests/test_recorder.py`, six cases including 15-minute synthetic mono and stereo WAV recovery, checkpoint boundaries and duration/header validation. Evidence in external QA folder `capture-f119e8e/recorder`. Staff review passed the native counter, stop reason and background file checks. Physical input, interruption, low storage and subjectively audible results remain unqualified.

## 02 · Simultaneous inputs

- Added 2–8 individually mapped mono tracks from one interface, including input destination choices, mixed new and existing layers, replace, one Undo, and recovery. The exact width and one media stream track are required. Room, clip and track checks account for all selected pins, even if a failed routing operation needs new dry tracks. The first pair feeds headphones, as disclosed in the settings. The recording meter and committed waveform cover all saved pins.
- AudioWorklet transfers use the same bounded 48-buffer pool, up to 12 MiB of PCM at eight channels, with one shared timing map. The IndexedDB journal keeps the old mono/stereo format and adds mapped planes atomically. Reject malformed, misaligned or nonfinite input on recovery and leave the journal locked. Recovered dry tracks never apply the lost live arm plan.
- First timed test incorrectly expected a constant through the final zero-padded overlap of a stretched punch. Updated it to verify the interior amplitude and exact lane ratios through the boundary. Added eight-channel clock, malformed map, assignment conflict and waveform tests requested in staff review. No DSP change to hide the boundary.
- Local pass, web type check, 41 scoped unit cases and 42 browser cases in input.spec.ts, with 33 fixture skips. Chromium ran the controlled four-pin cold recovery, per-pin PCM and three-pin combined layer/replace, Undo/Redo checks. Firefox and WebKit covered journal reload, failure and recovery. Evidence in external QA folder `capture-f119e8e`. Staff reviewed the core path. Physical multi-channel identification and audible results remain unqualified.

## 03 · Monitoring

- Added a headphone shortcut on first take and beside Add track. Input settings compare up to four seconds of the same selected source, starting at the playhead when inside its trims. Dry bypasses monitor processing only. Printed effects already in the source remain. Neither comparison accesses the microphone.
- Live FX bypass crossfades over 480 frames and keeps the monitor processing state running. Mute detaches both processors and remains latched through the take. One-take confirmation, foreground and route-change disarm remain in place.
- Staff review requested clarity for printed sources, final partial quanta and cancellation while the output settles. Added explicit labels and tests. Local pass, 47 scoped unit cases plus 11 monitor browser cases and one WebKit synthetic mic skip. Browser previews used a disconnected synthetic test buffer. No real headphones, route unplug or listening claims.

## 04 · Recording compensation

- Preserve the exact 48 kHz median of three cable probes and show the largest absolute residual. Correlation now runs on a cancellable worker, included in the offline cache manifest. Manual inspector shifts remain integer milliseconds.
- In-memory profiles cover at most 16 explicitly chosen device pairs, pinned channel maps and buffer modes. Check the measured capture rate on the next stream before arming. Defaults and unknown rates have no reusable profile. Route loss, reconnect and leaving the foreground clear measurements. Nothing enters the project or cloud.
- Staff review passed. Local pass, web type check, 49 focused unit tests. Browser output and delay suites passed four cases with two fixture skips. Chromium's synthetic three-burst return measured 2,311 samples with a six-sample maximum residual. The saved clip offset matched exactly and a 44.1 kHz change was refused. No physical cable or round-trip hardware measurement.

## 05 · Hardware status

- Input settings show the last checked route, including available device labels, browser channel numbers, additional output and cue pins, source rate when exposed, and session rate. Explicitly describe unknown system defaults. Device IDs are not stored in the project.
- Re-check source settings every 500 ms on the host thread while active in addition to immediate route, mute, focus and stream events. Refuse changed width, rate, device or sink, mute monitoring, clear calibration and protect the durable take. Host polling cannot exclude a hardware remap between checks.
- Staff review passed. Local pass, web types and 55 scoped units. Browser output/latency/fallback subset passed five cases with four fixture skips. Chromium simulated a silent device ID change and preserved the split pair. Physical hot plug, route labels and cable checks remain unqualified.

## 06 · Interrupted takes

- The recovery lock exposes a direct rescue ZIP with readable unsealed audio. When the new take cannot be read, the earlier project's export is labeled explicitly and no rescue button claims to include unavailable audio. Retry remains separate and cannot edit or publish a different document over the pending journal.
- Staff review passed. Browser test forced a failed seal, downloaded and reopened the rescue archive, verified both synthetic channels and matching lengths, then retried and reopened without duplication. Across the six capture and output suites, 93 browser cases passed with 39 fixture skips. Web types and 55 scoped unit cases passed. Logs in external QA `capture-f119e8e/capture-browser` and `capture-unit`. Real low storage, OS kill and physical route tests remain unqualified.

## 60 and 61 · On-device stems

- Retain accepted windows and one overlap only while Audio tools stays open. Resume re-verifies the authorized file. Changing the source, range, layout, approval or file drops progress. A user can explicitly discard it. Each worker waits for acceptance before continuing, and the host checks space between windows. No model copies, persistent checkpoints or remote fallback.
- Show model-use restrictions before selection and during DeFormer review. Check a hardware WebGPU adapter before reading DeFormer weights. Report output size and elapsed processing rate without promising GPU memory availability.
- Staff reviewed source identity, overlap, acknowledgments, quotas and UX. Local pass, web types, 18 synthetic unit cases and 10 browser cases with two fixture skips. The first UI probe matched hidden status text as well. Scoping it to the accessible status resolved that fixture issue. Tested exact resumed vs uninterrupted samples, cancellation and low-quota recovery with controlled workers.
- Diagnostic only, three synthetic 180-second production windowing passes emitted 8,640,000 aligned frames each. BS layout used 105 windows, both DeFormer layouts used 89. Sampled Node process RSS ranged from 165 to 233 MiB at emission. Runs took 7.38, 15.92 and 18.81 seconds without real inference, stored outputs or GPU use. Evidence `capture-f119e8e/full-window.log`, `stems-browser`, `stems-unit`. Real model speed, system pressure, page loss, separation quality and bleed are unverified. In-memory progress cannot survive a killed tab.

## 63 · Local loops and song sections

- Added Combine my loops in Starter Library. Search up to 128 local WAVs by filename, BPM and parsed key. Review filename tags, choose up to eight layers, assign sections and audition their starts. Adapt tempo using exact project marker coordinates, optionally transpose within a matching mode, then insert as editable tracks with a single Undo. Preserve full muted WAV originals and Warp settings for transformed clips.
- Scoped behavior includes WAV phrases up to 30 seconds, without automatic audio key detection or a remote catalog. Staff review added tag search. The initial WAV guard unintentionally changed the general duration error, now limited to the shorter loop path. Narrow phone tests switched to the visible clip timing label and disambiguated preview stop from transport stop.
- Local pass, 36 unit and 12 browser cases across Chromium, Firefox and WebKit. Logs in `capture-f119e8e/loop-unit` and `loop-browser`. Subjective transition and pitch quality remain unasserted.

## 65 · Desktop instrumental handoff

- Allow an optional bounded 31-bit seed, including zero. Display the requested ACE-Step version with the returned clip. Explain that changing hardware or runtime can affect repeatability. The offline helper checks for a compatible runtime and installed snapshot before launching, supports Ctrl+C and timeout, waits for the process to exit before removing scratch files and refuses to overwrite an existing reply. No atomic cross-volume copy guarantee.
- Staff review passed. Local pass, two synthetic CLI tests, three job protocol tests, 12 browser tests and web types. Evidence in external QA `capture-f119e8e/text-browser`. The CLI fixtures simulate inference to exercise seed, missing prerequisites, cancellation, cleanup and private output. No real model run, weight access, network service, or generated music quality assertion.

## 68 · Private candidate history

- Desktop render jobs can retain requests and results explicitly. Up to 32 encrypted copies or 64 MiB per device origin with an estimated 32 MiB reserve. Readable settings include project and inserted item IDs, seed, requested engine, time, duration, size and review status. Codes, prompts, output text and decoded PCM are excluded from the index. No cloud sync. Removing a copy preserves project edits and exported files.
- Staff review added explicit repeat insertion wording and an early size check. WebKit private storage refused a direct Blob write. Switched to encrypted ArrayBuffer storage. The restart fixture also needed to wait for the download and for rejected status to commit before reloading.
- Local pass, five scoped units and 15 browser cases including restart, accepted and rejected jobs, repeat code entry, preview, deletion and earlier insertion survival. Evidence `capture-f119e8e/history-browser`. This is a device-local index. Project identity is rechecked on open. Inserted references track identity, not subsequent edits. The exact model build and deterministic regeneration are unverified.

## 73 · Offline language selection and review

- Accept 13 language tags for local Mac voice lookup or offline desktop translation requests. OPUS handles English to Spanish. Other directions require M2M100 418M and a vocabulary match. Use Python 3.12 or newer, the existing Windows bundle or a compatible Mac/Linux Python environment with SentencePiece 0.2.1. Set OPENSTUDIO_M2M100_ROOT for the model folder. The adapter verifies the repository-pinned model hashes. No installation or fallback from a job.
- Require language and timing confirmation before insertion, display cue overrun and drop prior review after edits. Reject unsupported, incomplete, identical or mismatched language requests. Staff review highlighted the Python version requirement, now shown in the UI.
- Local pass, four CLI cases, six units, 18 browser cases and web types. The first CLI fixture update missed the new mock branch and was corrected before rerunning. See external QA `capture-f119e8e/helper` and `language-browser`. Synthetic handoffs exercise local routing and missing-engine refusal. Mac voice installation, all language models, transcription, intelligibility and translation quality remain unverified.

## 76 · Reference picture

- Session options now edits a signed start time with exact frame round trips. Saving the filename, byte count, modified time and offset locally is opt-in per project. The next session asks to relink the file and confirms mismatches. Unlink forgets the hint. Metadata is a hint, not a content fingerprint. Movie bytes stay out of project archives, sync and audio exports.
- Muted playback uses the project position, external clock speed and visible state. Pause at the edges or in the background and align after resume or a seek. The video does not control the audio clock.
- Staff review passed. Local pass, three timing and metadata units, six narrow browser cases and web types after a JSX typo correction. Evidence `capture-f119e8e/picture-browser`. Decoder behavior, physical sync error and dropped-frame rates remain unqualified.

## 02 · Interruption harness follow-up

- During the shared browser matrix one Chromium ended-track case read zero at the saved midpoint instead of 0.23. Its signal crossed independent real-time AudioContexts under concurrent CPU load. The exact origin of that zero was not observed. Isolated the interruption fixtures from clock starvation by generating the two synthetic ADC planes on the recorder clock. Left the MediaStreamTrack, normal stream and stereo integration cases, real worklet, interruption listeners, journal and reload paths in place.
- All prior assertions remain, with an additional all-frame constancy assertion in every interruption scenario. Local pass, 24 Chromium cases in three concurrent repetitions of the eight split, stereo and interruption cases under load. See `capture-f119e8e/fault-browser`. This does not establish the reliability of a real interface.

## 77 · Dialogue handoff

- Import scripts with the desktop dialogue CSV parser. Preserve speaker, language and frame-accurate timing in editable projects and export only the approved script lines. Source and target scripts import as separate lines. Spreadsheet-operator prefixes are refused in CSV output. SRT remains available.
- Review six lines per page, explicitly select takes across pages and commit together through the existing project history. Approving a replacement retains up to seven previous decisions per cue. Changed media, position, duration or trim invalidates a take. Stale alternates cannot be selected until they are reviewed again. Clearing decisions never removes media.
- Local pass, four targeted units and nine browser cases. Tests reopened a ZIP with an approved take and alternate, verified stale-take refusal and used the desktop parser to read exported script timing. Corrected a type error in removing the last alternate and passed the web type check. Evidence `capture-f119e8e/cues-browser`. Retain an editable ZIP for approvals and audio. CSV does not convey media, voice rights, character assignments or signed approvals into the native production document.

## Combined qualification

- Both independent reviewers passed the interruption harness and batch dialogue review. Clarified that editing the cue clears approval and all alternates.
- Local pass, web types, 76 browser cases with 35 fixture skips across input, picture, text jobs and cues, plus 13 focused units. The Python 3.12 multilingual adapter refused an empty model directory without writing to it. Evidence `capture-f119e8e/final-browser` and `final-unit`. No release build, live services, microphone, device tests, inference with real weights or subjective listening evaluation in this work record.

## 02 · Stereo MediaStream timing follow-up

- The larger suite observed a zero at the midpoint of a real two-channel synthetic MediaStream recording. The first attempt to share a single AudioContext across both sides still had four midpoint failures in 16 cases. A worklet interception probe did not see the request, so it yielded no usable data and was removed.
- Diagnostic only, a parallel native AnalyserNode probe with the original 800 ms wall wait yielded just 3,968 to 14,592 frames across eight runs under load. Both captured planes included 1,344 zero samples in each run. The input monitor showed silence before the steady signal. Waiting for the fifth committed journal block instead yielded 69,504 to 81,280 frames in six instrumented runs. These measurements support a startup timing race but cannot attribute each individual zero to a specific upstream event.
- Removed all temporary probes. The final two tests use the original real Web Audio source and recorder clocks, retain the original midpoint and undo/reload assertions, and wait for actual local save progress. Both channels must have equal lengths of at least 40,960 frames, with at least 32,768 simultaneous reference-value pairs in total. The latter is not a claim of uninterrupted signal. Staff review passed. No app, build, deployment, physical microphone or desktop changes in this follow-up.
- Local pass, 16 Chromium runs across four workers with no retries. External QA `capture-f119e8e/stereo-verified`. Diagnostic logs `pair-probe`, `ingress-analyser` and `ingress-journal`. Physical startup delay and signal gaps still require device checks.
- Full input suite on the existing private preview, 43 passed and 35 fixture skips in 39.2 seconds without retries. Chromium ran 26, Firefox ran nine with 17 skips and WebKit ran eight with 18 skips. See `capture-f119e8e/input-verified`. Port 4309 released.
