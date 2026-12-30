# OpenStudio Release Smoke Checklist

Use this checklist for every release candidate before publishing installers, manifests, or appcasts.

## Local RC Gate

### Local voice cloning across desktop platforms

Use the [desktop feature comparison](platform-feature-availability.md) to
identify the supported CPU, interpreter and credential store. Record the
exact app revision and package for each platform.

1. Run the installed app with `--voice-cloning-regression-headless --report <fresh-folder>/report.json`.
   Use a disposable user profile with an unlocked credential store. The
   suite uses generated signals and a virtual input. It can create a local
   protection key. Check that an unavailable store refuses enrollment.
2. Set up the CPU model in an empty folder through **Install to…**. With a
   fresh report directory, add `--clone-model-parent <selected-folder>` to
   the command above. This exercises the installed model on two lines,
   including prompt reuse. It does not download a model or use saved voices.
3. With permission, check a real 3–15 second recording, enter its English
   transcript and audition the resulting line. Verify cancel, restart,
   deletion, placed WAV recall and export. Test a disconnected model drive
   and a failed repair. Keep recordings and key material out of reports.

4. In a fresh disposable profile run `--speech-regression-headless --setup-stock-for-test --report <fresh-folder>/report.json`
   to install and exercise Studio A/B. This downloads the pinned stock pack.
   Reopen a project with a retained Microsoft voice and verify that regenerating
   requires explicit voice selection.
5. For BanglaBox, run the cloning check from step 1 with
   `--setup-banglabox-from-snapshot <absolute-snapshot-path>`. This contacts
   the model host for verification and installs Python packages into the new
   report folder. It uses the synthetic test signal, verifies the protected
   inventory, renders one Bengali line and removes only the fixture pack.

   For IndicF5, launch the desktop app with these arguments.

   ```text
   --ui-performance-review --isolated-production-review --report <absolute-fresh-folder>/review.json
   ```

   On macOS and Linux this mode and the headless cloning and collaboration
   checks use a separate entry in the real credential store.
   In **Speech & Voices**, choose Hindi and install the verified IndicF5
   snapshot including its vocoder in a fresh folder. Import a permitted WAV,
   confirm its exact words and save. Restart with the same report path. Use
   the saved voice to generate Hindi and Bengali, check both WAVs, insert
   at different playhead positions and undo and redo each insertion. Import a
   timed Hindi SRT cue in **Dub to picture**, generate a take, approve it and
   verify that the timeline stays unchanged until insertion. Check Undo, Redo
   and the position of the rendered line in the master WAV. A locked
   test keyring must give an access warning without a deletion offer. Unlock
   and reopen before testing deletion. Verify that a changed reference cannot
   be deleted by a stale confirmation and that removing the test voice and
   pack preserves generated audio and the input snapshot. This offline
   audio-device review does not test the physical outputs.
6. Try a cropped H.264 export. Check the selected FFmpeg encoder, frame count,
   duration and decoded audio. Run `--isolated-plugin-self-test <fresh-folder>`
   and `--collaboration-regression-headless --report <fresh-folder>/report.json`
   with a disposable unlocked account. Check restart after worker failure and
   explicit local application of a reviewed placement.

Separate compiler checks, virtualized tests and direct hardware results.
Successful generation alone cannot establish pronunciation or likeness.

### Unpublished 0.1.10 Windows verification plan

1. Review the exact previous application tag, committed tree difference and local
   feature changes. Validate the resulting candidate notes before packaging.
2. Exercise offline window startup, shutdown and detached-window lifecycle in
   normal and safe modes with a dedicated WebView profile and report directory.
   Run from a Release payload and record whether it was installed or extracted.
3. Check that the final payload contains the expected frontend, runtime tools,
   speech/video workers, model manifests and licences. Identify any model weights,
   personal content, development tools or unexpected large files in that payload.
4. After the final Release build, prepare an unsigned installer in a private
   output directory. Inspect its contents independently and compare to the source
   payload when an extractor supports this Inno format. Keep installed upgrade,
   uninstall, signing and distribution results separate from inspection.

**Local baseline, November 18.** Both Release lifecycle runs passed under a
standard Windows user in distinct private WebView profiles. The ordinary run
passed 100 checks and safe mode passed 91. Both reported zero audio-device
starts and callbacks. An earlier payload snapshot contained an older
translation worker, a Python bytecode cache and an obsolete online WebView
bootstrapper. The Windows validation now checks the optional workers and
licences against available source assets and the Inno file list filters both
local leftovers. An injected optional model file was rejected by the lean
bundle check. The current machine has a desktop 0.1.08 install and Store
0.1.9.0; the production Inno script requests admin privileges and owns shared
project associations. An installed upgrade requires a separate environment.

The final **private, unsigned** installer is
`dist/video-dubbing-rc/OpenStudio-Setup-x64.exe`, 275,903,748 bytes,
SHA-256 `01c0c19696d1d0515b5ceb5fa144229cae8ccf902bf739ecf28b83c0195bc8d7`.
The standard packaging entry point validated the notes and runtime. Independent
archive extraction and comparison verified the hashes of all 1,374 expected
files (393,240,909 bytes), including 177 frontend files. The extracted runtime
passed the lean check, with the pinned FFmpeg/FFprobe, speech workers, manifests
and licences present. The sole bundled ONNX model was the 230,444-byte Basic
Pitch detector. The two required Windows installers account for 220,872,600
uncompressed bytes. The developer bytecode cache and obsolete bootstrapper
were absent. [Per-file desktop manifest](../output/review/dubbing-release-rc/final-payload.json)

The executable extracted from this installer has SHA-256
`a5e7d2d2887cd055b0562358232288ecbd36c163abf8ad9e0e02287f1d8359d6`.
It passed all 100 ordinary and 91 safe-mode lifecycle assertions as a standard
user, with separate private WebView profiles and zero audio callbacks.
[Normal lifecycle](../output/review/dubbing-release-rc/final-normal.json) · [Safe lifecycle](../output/review/dubbing-release-rc/final-safe.json)
The existing desktop and Store versions were verified after both runs.
An elevated per-machine Inno install, upgrade, repair and uninstall still
require an isolated Windows machine with the previous desktop release.

**Store archive continuation.** Verify that the Store allowlist includes the
same pinned FFprobe and FFmpeg as the direct installer, preserves the speech
workers and licences, and omits worker caches and standalone prerequisites.
Build the canonical unsigned 0.1.10.0 archive with the pinned fixed WebView2
CAB, compare the unpacked payload, then report registration checks separately.

The SDK produced the canonical `SouravDas.OpenStudio` x64 archive in
`dist/video-dubbing-rc/store/OpenStudio-0.1.10.0-x64.msix`. It is
464,799,271 bytes, SHA-256
`6d6d3a3295687ab9beef763055d660e508986add563fb00634c172c8975aac34`.
MakeAppx pack/unpack verified the staged payload. Independent ZIP/block-map
inspection verified all 17,165 SHA-256 blocks across 2,014 payload files,
including the fixed WebView2 runtime. All shipped scripts, frontend assets,
licences and project media tools matched the Release input. The desktop
prerequisite installers, worker caches and optional speech weights were absent.
The private registered-identity results are recorded separately in the testing
guide. Public-family upgrades and Store certification remain open.
[Store block verification](../output/review/dubbing-release-rc/store-independent.json) · [Registered Windows workflow](testing.md#november-18-video-and-dubbing-verification)

- Review the exact release diff and write `docs/releases/<version>.md` with concrete
  changes, known issues, upgrade notes and a source link. Run
  `python tools/validate-release-notes.py --version <version>`; unfinished templates
  or notes for another version must block packaging and publishing.
- Run `./tools/run-windows-rc.ps1 -Version <candidate-version>` before pushing any release tag.
- Do not tag a release until the local Windows RC installer path has been validated successfully in both normal startup and `--ui-safe-mode`.
- Treat `--startup-self-test` as dependency/asset preflight only. It does not
  replace a visible `boot-ready` result from the packaged frontend.
- A Debug pass is not a Windows Release pass. Run the lifecycle checks against
  the installed Release executable.

## Branding and public download consistency

- For branding changes, regenerate from the approved master and rebuild the
  candidate configuration; see [branding.md](branding.md). Verify the menu mark,
  native executable/bundle/window icon, taskbar/Dock/launcher and Store tiles as
  applicable. Reopen/reinstall the candidate when checking OS icon caches.
- Confirm the main and documentation README images use the current generated
  PNG. Coordinate the website favicon, web manifest and social card separately.
- After publishing, compare the website's displayed version, filenames and sizes
  with the exact GitHub installer assets. Verify the stable redirect/update-feed
  endpoints separately. A website deploy cannot update an installed app's icon.

## Window Lifecycle Matrix

Run this matrix from the packaged app while audio is active. Repeat close/reopen,
rapid-close-during-load, sleep/wake, and a second cold launch on each real-machine
release-candidate platform.

| Window role | Required lifecycle | Success signal |
|---|---|---|
| Main shell | Cold launch, close, relaunch | `boot-ready` and responsive UI |
| Detached Mixer | Detach/open, close, reopen | `boot-ready`; audio continues |
| Detached MIDI editor | Detach, dock/close, reopen; repeat with two different MIDI sessions | `boot-ready`; the correct session returns |
| Detached pitch editor | Detach, edit, Undo/Redo, dock, native close/reopen; replace source/project | `boot-ready` plus hydrated canvas; one edit/history owner; stale commands rejected |
| Built-in effect editor | Open, close during load, reopen | `boot-ready`; controls and audio recover |
| Third-party plug-in editor | Open, close, reopen at least one available native editor | Native editor paints; audio continues without a blank or hung window |
| Separate process | Enable **Separate process (crash protection)** before **Add**, open the isolated native editor and reopen a project copy. Run `--isolated-plugin-self-test <new-directory>` on each desktop. | The browser shows added latency, the preference survives reopening and the native worker test passes. Check editor focus, state recall and render alignment separately. |

For the main, mixer, MIDI, pitch and built-in effect windows, verify native
title-bar movement, resize, minimize/restore, snap and mixed-DPI monitor moves.
On an idle Windows desktop, opt into actual mouse input with
`OPENSTUDIO_WINDOW_INPUT=1`; use `OPENSTUDIO_WINDOW_CYCLES=50` for repeated pitch
close/reopen and a 600-second harness timeout. Confirm no secondary browser
components survive final retirement. Repeat against the installed Release app;
build-tree evidence does not qualify installation or first-launch permissions.
See [desktop qualification](testing.md#desktop-and-recording-acceptance)
for checkpoint recovery and sustained microphone capture acceptance. Treat
Linux Xvfb/Openbox evidence as X11/XWayland, not native Wayland qualification.

## Windows

- Install `OpenStudio-Setup-x64.exe` on a clean machine or VM.
- Repeat the installed Release check on real Windows 10 and Windows 11 standard-user machines; include one machine with Controlled Folder Access or comparable endpoint policy when available.
- Confirm the installer provisions or repairs WebView2 Runtime and VC++ Redistributable before offering `Launch OpenStudio`.
- Confirm the installer shows which step it is on while copying files, installing VC++, installing WebView2, and validating shell startup.
- Confirm the installed app launches without a frontend dev server running.
- Confirm the installed app does not show a full black window.
- Confirm `webui`, `effects`, `scripts`, `models`, and every executable/DLL in
  the checksum-pinned FFmpeg runtime manifest are present in the installed app
  directory.
- Confirm `licenses/FFmpeg-PROVENANCE.json`,
  `licenses/FFmpeg-RUNTIME-MANIFEST.json`,
  `licenses/FFmpeg-SOURCE-LOCK.json`, and the FFmpeg/LAME/libogg/libvorbis
  license texts are present. Confirm the immutable matching complete
  corresponding-source asset is available before publication.
- Confirm the checksum-validated YSFX/WDL, dr_libs, stb, CLAP, Signalsmith,
  ARA, and Basic Pitch notices are present under `licenses/`. Also confirm the
  notices copied from the pinned NAMCore/Eigen source and, when enabled, the
  provenance-verified ONNX Runtime installation are present.
- Confirm `prereqs/windows/MicrosoftEdgeWebView2RuntimeInstallerX64.exe` and `prereqs/windows/vc_redist.x64.exe` are present in the installed app directory.
- Confirm `%APPDATA%\OpenStudio\logs\OpenStudio_Startup.log` is created on first launch.
- Confirm the startup log reports `Embedded browser backend supported: Yes`.
- Confirm the startup self-test passes before launch is offered.
- Confirm the startup log records `Frontend startup state: boot-ready`.
- Confirm preflight and every WebView2 role use
  `%APPDATA%\OpenStudio\WebView2UserData`, outside the protected installation
  directory, and confirm the blank-window watchdog remains active.
- Confirm a missing `basic_pitch_nmp.onnx` model does not block the base app shell from launching.
- Confirm `OpenStudio.exe --ui-safe-mode` renders the safe startup UI visibly.
- If startup fails, run `./tools/inspect-installed-windows-app.ps1` on the test machine and archive the generated report.
- Open a blank project and confirm audio devices enumerate successfully.
- On a real audio interface, switch input/output device, sample rate, and buffer
  size; then monitor, record, play, export, sleep/wake, and relaunch.
- Create an audio track, arm it, and confirm monitoring works.
- Import an audio file and confirm waveform peaks appear.
- Save a new project as `.osproj`.
- Open the saved `.osproj` by double-clicking it in Explorer.
- Save and reopen a new `.osproj` project and confirm its media and FX state round-trip.
- Open the mixer, add a built-in OpenStudio effect, and confirm audio still passes.
- Scan, open, close, and reopen at least one available VST3 editor and one CLAP
  editor while audio is active.
- Confirm the base install does not include a bundled `python/` runtime folder.
- With BS-RoFormer SW missing, choose `Open AI Tools Setup` in Stem Separation. Confirm the same setup window as the toolbar AI button opens with BS-RoFormer SW selected under Stem separation. Close without installing and check the clip selection.
- Confirm Stem separation lists BS-RoFormer SW and DeFormer with six and twelve stems. Music generation has its own section for the five song and audio generators. Confirm all 17 entries show This computer, and an unavailable probe by itself never marks hardware unsupported.
- Choose `Install BS-RoFormer SW`. Check progress, cancellation and retry. Confirm the app stays responsive during setup and the original clip remains selected.
- Run a short export and confirm the output file is written.
- Trigger `Check for Updates...` and confirm the manifest request succeeds.
- Validate update behavior from the previous public version to the candidate build.
- Confirm uninstall removes the app cleanly.

## macOS

- Install the `.dmg` output on a clean machine.
- Exercise the packaged app on real Apple Silicon and Intel Macs, including the
  oldest supported macOS on at least one machine; hosted runners and a universal
  slice check do not replace this gate.
- Confirm the app launches offline without a frontend dev server.
- Confirm runtime assets are bundled inside the app resources.
- Confirm the app bundle startup self-test passes.
- Confirm the startup log reports the packaged frontend and shell-critical startup assets as present.
- Starting with a freshly browser-downloaded DMG, record `xattr -p com.apple.quarantine <dmg>` and the exact Gatekeeper result before changing the artifact.
- For an unnotarized build, check the DMG includes **Start Here.txt**. After verifying the checksum, install both apps together in Finder and eject the DMG. Test OpenStudio and, after quitting it, Support. Check each first launch, per-app approval if needed (**Privacy & Security > Open Anyway**) and relaunch. Preserve quarantine. Stop on malware or damage warnings.
- Install Support alone into a new folder with no adjacent OpenStudio.app. Confirm it opens after approval, runs diagnostics and can save the report. Verify that declining access fails cleanly and leaves earlier reports intact.
- Run the native-window lifecycle smoke test against the packaged app and require `boot-ready` from main, Mixer, MIDI, and built-in editor views across close/reopen cycles.
- If signing/notarization credentials are enabled, require `codesign --verify --deep --strict`, `spctl` acceptance, and a successful first launch with quarantine intact.
- If startup is forced to fail, confirm the startup doctor/fallback identifies the failure branch and shows the log/safe-mode recovery path.
- Open a blank project and confirm audio device setup works.
- With a real CoreAudio interface, switch input/output device, sample rate, and
  buffer size; grant microphone access, then monitor, record, play, render,
  sleep/wake, and relaunch.
- Scan, open, close and reopen available VST3, CLAP and LV2 editors while audio
  is active. Verify a macOS `.clap` bundle appears once per plugin class.
- Open a copy of an older project with Audio Units. Verify the unavailable
  effect retains its identity, state and automation after saving and reopening
  the copy. Keep the original project and any rendered stems intact.
- Import audio, edit, and export a short render.
- Confirm WAV/AIFF/FLAC work without FFmpeg. Then install a system `ffmpeg` on
  `PATH` and confirm an MP3/OGG conversion succeeds; the app bundle itself must
  not contain an unpinned `ffmpeg` binary.
- Save a new `.osproj` project and reopen it manually from Finder.
- Save and reopen a new `.osproj` project and confirm its media and FX state round-trip.
- Confirm the base app bundle does not include a bundled `python/` runtime folder.
- With the optional runtime missing, choose `Open AI Tools Setup` in Stem Separation. Confirm the toolbar AI button opens the same window. Verify the selected model, progress, responsiveness and return to the original clip.
- Trigger `Check for Updates...` and confirm the stable manifest request succeeds.
- Validate update behavior from the previous public version to the candidate build.

## Linux

- Build the portable baseline on Ubuntu 22.04; do not relabel a newer-host binary.
  Run `python3 tools/validate-linux-abi.py --root <payload> --max-glibc 2.35
  --require-os ubuntu:22.04 --report <evidence.json>` on that baseline. Retain
  each executable/library's hash and loader/version checks, including ONNX.
- For every advertised Ubuntu/Debian/Mint/Fedora version, download its exact
  `.deb`/`.rpm` in a clean desktop, double-click it, authenticate normally, launch
  from the menu, and reboot/relaunch. Verify dependency resolution without
  development packages. CLI installation in CI is additional evidence only.
- Exercise upgrade/reinstall/removal with a project, recordings and presets
  present, and verify their preservation. Test `.osproj` double-click from a
  path with spaces/non-ASCII characters. Native updates must not replace managed
  files with an AppImage.
- Run `python3 tools/run-linux-qualification.py --app <installed-executable>
  --output <fresh-directory> --desktop --render --features`. WebKit data/cache
  are isolated per check; pinned JUCE configuration and host audio remain shared.
  Repeat normal/safe startup under load and archive every failed attempt.
- Record known Audient analog sources through the installed track graph and
  audition monitoring/playback/export. Repeat supported buffers/rates, sustained
  audio, unplug/reconnect, and suspend/resume. Silent probe captures do not pass
  physical source, subjective quality, or latency gates.
- Test actual external VST3/CLAP/LV2 processing, editor lifecycle and state recall;
  successful discovery alone does not qualify these workflows. Test optional AI
  in its managed runtime with real models separately from base-app startup.
- Verify GitHub provenance with `gh attestation verify <installer> --repo
  sdevil7th/OpenStudio` after the release workflow runs. Record RPM/repository key
  identity separately; provenance does not remove the OS local-package warning.
- AppImages use `OpenStudio-<version>-linux-x86_64.AppImage`. Keep old assets and
  update-feed contracts intact. The current host-WebKit approach still needs
  prerequisites and a separate Ubuntu 22.04 catalog/Firejail test; a native
  package pass does not establish AppImage self-containment.
- Validate both the raw Release output and the extracted AppImage payload with
  `tools/validate-runtime-bundle.ps1 -Platform linux -ExpectedVersion <version>
  -EnforceLeanBundle`.
- Confirm `OpenStudio.version` exists and exactly matches the candidate version;
  a missing, empty, or mismatched manifest is a release failure.
- Run `--startup-self-test` under `xvfb-run`, then launch the AppImage visibly on
  an x86-64 desktop and confirm the frontend reaches `boot-ready`.
- Confirm no FFmpeg binary is bundled. Test one FFmpeg-backed operation both
  without `ffmpeg` on `PATH` (actionable failure) and with the supported system
  package installed (successful operation).
- Test local NAM loading without a keyring. On Linux, test token persistence
  with `secret-tool` and an active Secret Service.

## NAM Rack on Windows, macOS and Linux

- Open a saved amp and cabinet on a stopped track with monitoring off.
  Confirm the cabinet appears before playback. Check that a genuinely missing
  file still offers recovery.
- In the installed release, choose **Open Capture Library → Connect TONE3000**.
  Confirm sign-in opens without a developer ID. Select a tone, wait for
  **Connected to OpenStudio**, switch back and verify the pack. Repeat with
  **Browse** and the TONE3000 toolbar **×** after sign-in. Verify connection
  without selection, no rack changes and the signed-in library after restart.

## Updater And Release Metadata

- Confirm `releases/latest.json` and `releases/stable/latest.json` match.
- Confirm `releases/ai-runtime/latest.json` and `releases/ai-runtime/stable/latest.json` match when AI runtime metadata is part of the release.
- Confirm the GitHub Release contains the uniquely named metadata assets:
  - `OpenStudio-release-latest.json`
  - `OpenStudio-release-stable-latest.json`
  - `OpenStudio-ai-runtime-latest.json`
  - `OpenStudio-ai-runtime-stable-latest.json`
  - `OpenStudio-appcast-windows-stable.xml`
  - `OpenStudio-appcast-macos-stable.xml`
  - `OpenStudio-appcast-linux-stable.xml`
- Confirm the checksum file attached to the GitHub release matches the published binaries.
- Confirm `appcast/windows-stable.xml` points to the published Windows installer.
- Confirm `appcast/macos-stable.xml` points to the published macOS DMG.
- Confirm `appcast/linux-stable.xml` points to the published Linux AppImage when present.
- Confirm AI runtime metadata points to the published GitHub AI runtime assets with the correct SHA-256 and size.
- Confirm the website repo deploy has completed before validating `openstudio.org.in`.
- Confirm the public metadata and appcast URLs on `openstudio.org.in` no longer return the SPA HTML shell.
- Confirm `https://openstudio.org.in/releases/ai-runtime/latest.json` and `https://openstudio.org.in/releases/ai-runtime/stable/latest.json` are live and uncached.
- Confirm `https://openstudio.org.in/download/ai-runtime/windows/latest`, `https://openstudio.org.in/download/ai-runtime/macos/latest`, and `https://openstudio.org.in/download/ai-runtime/linux/latest` redirect cleanly if those convenience endpoints are enabled.
- Run `./tools/validate-published-release.ps1 -MetadataDir dist/release-metadata -Channel stable -ReleaseSiteUrl https://openstudio.org.in -ValidateRedirects` after deploy and confirm it passes.

## Launch Sign-Off

- Confirm release notes are final.
- Confirm known issues are documented.
- Confirm support contact details are published.
- Confirm rollback instructions are ready if the update feed needs to be reverted.
- Record signing/notarization state separately from first-launch reputation.
  A valid signature alone is not proof of SmartScreen reputation or Gatekeeper
  acceptance.
