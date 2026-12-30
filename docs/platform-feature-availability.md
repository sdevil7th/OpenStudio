# OpenStudio features by desktop platform

**Windows, macOS and Linux** share the same workflow for a narrated screen recording in the development build. Import a movie and subtitles, record a take or generate speech, then export the movie with your new mix. A recorded take requires no speech engine. The new stock voices support Intel Macs too. The optional cloning tools on Mac require Apple silicon and macOS 14 or newer.

## Which version are you running?

| Version reviewed | What to expect |
| --- | --- |
| [Released 0.1.09](releases/0.1.09.md) · [ecb2a1f](https://github.com/sdevil7th/OpenStudio/tree/v0.1.09) | Recording, mixing, MIDI, plug-ins, pitch editing, stem separation and the separate OpenStudio Support app. The new speech and movie delivery workflows came later. |
| [PR #42 at b553971](https://github.com/sdevil7th/OpenStudio/compare/v0.1.09...b553971df2a1669d7431345806410ca1662b1519) · 0.1.10 **unreleased** | Adds linked video editing, dialogue, speech, project tabs, comp playlists, MIDI clip launching, AAF exchange and a render queue. [Qwen in this revision is Windows-only](https://github.com/sdevil7th/OpenStudio/blob/b553971df2a1669d7431345806410ca1662b1519/Source/VoiceCloning.cpp#L25-L29). See the [candidate notes](releases/0.1.10.md) and [release hold](roadmap.md#L9-L15). |
| Local changes on top of b553971 · **unreleased** | Shared stock and cloning workflows, edited H.264 through compatible FFmpeg builds, local shared placements and separate-process plug-in hosting on all three desktops. Mac builds add CLAP bundle discovery and turn off Audio Units. |

The rest of this guide describes the **unreleased working tree**. The links identify the code that decides availability. Hardware, drivers, model access and the contents of the installed package matter. A shared implementation does not establish that every installer or device has passed testing.

## Speech and dubbing

Open **View > Dialogue & Dubbing…** and import an SRT or add a cue at the cursor. Record or import speech if a generator is unavailable. Listen against picture, check the end of each line and approve the chosen takes. **Insert scene** places the approved language on a new track. **View > Video & Export…** offers the movie, mix and optional subtitle file. See the [menu commands](../frontend/src/components/MenuBar.tsx#L357) and [scene walkthrough](speech-synthesis.md#dub-a-scene).

### Choose a voice or language tool

| What you want to do | Setup on the supported desktops |
| --- | --- |
| [Read a line without recording](speech-synthesis.md#generate-and-insert-speech) | **Studio A** and **Studio B** use [eSpeak NG](../tools/stock_speech.py). Open **Speech & Voices… > Narrate > Local models > Offline stock voices**. Choose a folder and approve the roughly 10 MB download. Allow 64 MiB free and install 64-bit Python 3.10 or newer. Generation works offline and returns word timings when available. Use US English for per-word IPA and pauses. |
| [Read in your own voice](speech-synthesis.md#experimental-local-voice-cloning) | **Qwen3-TTS 0.6B** uses one permitted excerpt and the CPU. See the machine requirements below. |
| [Design an original voice](../Source/VoiceDesign.inc) | **VoiceDesign** uses the Qwen environment plus a separate 4.52 GB checkpoint. Describe the voice, generate a sample and listen before saving it for reuse. |
| [Read Hindi or Bengali](speech-synthesis.md#use-one-permitted-voice-in-english-and-hindi) | **IndicF5** supports Hindi and Bengali with the exact reference words and approved Hugging Face access. **BanglaBox** supports Bengali. Each has its own Python environment and model files. Check the [space estimates](speech-synthesis.md#L125-L138) before downloading or importing a snapshot. Initial setup still checks the model inventory online. |
| [Draft a transcript or time words](../Source/ReferenceTranscription.inc) | **Whisper** uses the Qwen environment with optional model downloads. Draft English reference words, or [draft cues from picture](speech-synthesis.md#draft-dialogue-from-a-linked-picture) and align short single-speaker takes in English, Spanish or German. Correct recognition errors before saving. |
| [Translate a saved cue](../Source/VoiceCloning.cpp#L746-L785) | Install the selected translation pack in the Qwen environment. **OPUS-MT** translates English to Spanish. **M2M100** offers more language pairs. Review each draft before generating speech. |

**Earlier sessions.** New stock readings use eSpeak NG on every platform. Previously generated Microsoft voice recordings keep their original identity. Keep the WAVs with the project to play those takes. To generate another reading, explicitly choose a current voice and update the character or line assignment. [The stock worker rejects unavailable IDs](../Source/LocalStockSpeech.inc).

### Machine requirements for cloning and optional models

Use 64-bit Python with `venv` and `ensurepip`. The [Qwen environment](../tools/voice_clone.py#L190-L211) is also used for VoiceDesign, transcription, alignment and translation. [Indic packs](../tools/indic_speech_install.py) use separate environments on the same supported computer types. You can use recorded takes or stock speech without setting up Qwen.

| Desktop | Qwen CPU setup | IndicF5 and BanglaBox | Saved references and protected records |
| --- | --- | --- | --- |
| Windows x64 | CPython 3.13 | CPython 3.10 or 3.11, CPU or compatible NVIDIA CUDA | [Original Windows account with DPAPI](../Source/VoiceCloning.cpp#L122-L132) |
| [Apple silicon, macOS 14+](../tools/voice-clone-requirements-macos-cpu.txt#L1) | Native CPython 3.11–3.13 | Native CPython 3.10 or 3.11, CPU | [Unlocked login Keychain](../Source/VoiceReferenceProtection.cpp#L56-L105) |
| [Linux x86-64, glibc 2.28+ for Qwen](../tools/voice-clone-requirements-linux-cpu.txt#L1) | CPython 3.11–3.13 | CPython 3.10 or 3.11, CPU or compatible NVIDIA CUDA | [libsecret-1 and an unlocked default Secret Service keyring](../Source/VoiceReferenceProtection.cpp#L129-L186) |

### Set up your own voice

1. Choose **View > Speech & Voices…**, then **Narrate**, **English**, **Qwen3-TTS** and **Add my voice**. Record one clear speaker or import a [mono or stereo WAV at 8–48 kHz, up to 256 MiB](../Source/VoiceCloning.cpp#L232-L258). Review a clean 3–15 second phrase. An exact English transcript is optional. Confirm permission separately and save the voice. See [reference review](speech-synthesis.md#use-one-permitted-voice-in-english-and-hindi).
2. Allow [12 GiB free for setup and 16 GiB RAM](speech-synthesis.md#choose-a-computer-and-set-up-qwen3-tts). Before the first installation, use [**Install to…**](../frontend/src/components/CloneEngineSetup.tsx#L23-L38) to pick a drive. Setup downloads 2.52 GB of model files plus Python packages. Keep the drive connected. OpenStudio checks access to the model and to your saved voice separately.
3. Generate a short test line. Check the voice, pronunciation and timing before generating the scene. Keep each cue to [160 characters at normal speed](../tools/voice_clone.py#L455-L480) and under 20 seconds. [Qwen supports ten output languages](../Source/VoiceCloning.cpp#L791-L801) including English. Changing the language leaves your script unchanged. For another computer, collect the placed WAVs with the project. Private voice references depend on the original account and key.

### Desktop verification on December 26, 2026

These results cover the unreleased development build on Apple silicon
and Ubuntu 26.04 x86-64. Both Debug apps used private test profiles and
synthetic speech. The Linux app used a virtual display and a private GNOME
Keyring session on the test computer.

| Area | Result on each computer |
| --- | --- |
| [Native desktop checks](../tools/check_desktop_workers.py) | **pass** · 297 checks across voice protection and cloning (108), local collaboration (25), stock speech (118) and isolated plug-ins (46). |
| IndicF5 | **pass** · Installed and verified the 14-file snapshot, saved a voice with its exact words, restarted, generated Hindi and Bengali, and inserted both at the playhead. Undo and Redo restored each placement. The second line reused the model and prompt. |
| Dub to picture | **pass** · Imported a timed Hindi subtitle, generated a take and approved it. The clip appeared only after insertion. Undo and Redo worked. The six-second stereo master WAV contained one clip starting at 1.5 seconds. |
| Removal and recovery | **pass** · After restart, OpenStudio rejected an outdated deletion request. Removing the test voice and pack left the generated recordings readable and the input snapshot intact. |

**Model access and storage.** An anonymous model download failed. The existing
approved Hugging Face sign-in on Linux succeeded. Both apps imported a local
copy of that snapshot and installed Python dependencies online. The tests used
the actual macOS login Keychain and Linux Secret Service with separate review
entries for the private voice, transcript and installation records. With the
test keyring locked, Linux showed an access warning and offered no deletion.
The Mac user's login Keychain was left unlocked. See [credential access](speech-synthesis.md#if-keychain-or-the-desktop-keyring-asks-for-access).

**Test method.** The native WebViews ran a scripted walkthrough in test copies
of the app. The driver supplied paths in place of system file pickers. It used
a synthetic 5.84-second English clip. The speech jobs produced non-silent
mono 24-bit WAVs at 24 kHz. The 48 kHz stereo dub matched the generated line
at every source sample position within one 24-bit step per channel. This test
rendered audio only. Waveform and duration measurements are **diagnostic_only**.

**Earlier development runs** on the same two machines covered these workflows
before additional native checks were added.

| Area | Earlier result on each computer |
| --- | --- |
| Qwen3-TTS | **pass** · 101 checks including the previous 96 base checks. The app rendered two lines at 24 kHz, reusing the model and prompt on the second line. |
| BanglaBox | **pass** · 100 checks including the previous 96. Each app installed and authenticated the snapshot, rendered Bengali at 24 kHz, removed the test pack and kept the source snapshot. |
| Other speech workers | **pass** · VoiceDesign generated a 24 kHz sample. Whisper returned a private reference draft and picture cues. Strict alignment covered 14 English, six German and six Spanish words. OPUS and M2M100 both generated English-to-Spanish drafts. |
| Edited H.264 | **pass** · A cropped test picture with an offset and a timed audio clip exported as H.264 through libx264 plus AAC. Decoding confirmed 50 frames in two seconds on each computer. |

**Windows x64.** The [two GitHub Actions jobs](https://github.com/sdevil7th/OpenStudio/actions/runs/51967362160) **passed**
on [QA revision 289ec10](https://github.com/sdevil7th/OpenStudio/tree/289ec104c9332c150263598c5fc0694e022a9ed9).
The Debug app passed 295 native checks across cloning (106), collaboration
(25), stock speech (118) and isolated plug-ins (46). The Python suites passed
111 tests, including the real Windows DPAPI installation check. Four POSIX
cases and one optional local stock pack fixture were skipped. The native
checks installed the stock pack. The [Windows workflow](../.github/workflows/windows-desktop-checks.yml)
used local fixtures for IndicF5. Generation with the gated IndicF5 weights
on Windows is **not_asserted**.

Voice likeness, pronunciation, physical audio hardware, third-party plug-in
editors and deadline performance remain **not_asserted**. See the
[repeatable checks](release-smoke-checklist.md#local-voice-cloning-across-desktop-platforms)
and the [candidate hold](roadmap.md#december-21-release-review).

## Video, export and session exchange

- **Media tools.** Linked video needs [FFmpeg and ffprobe](../Source/VideoExport.inc#L106-L124). [Windows packages the runtime](../CMakeLists.txt#L1303-L1358). On macOS and Linux AppImage, make both tools available to the launched app through its [executable search path](../Source/FFmpegLocator.h#L48-L74). [Native Linux packages](../tools/package-linux-native.py#L154) declare dependencies. [Snap](../packaging/snap/snapcraft.yaml#L61-L62) stages FFmpeg.
- **Keep the original picture.** All three platforms can [copy a compatible H.264, HEVC or MPEG-4 stream to MP4](../Source/VideoExport.inc#L237-L252) with new audio for up to one hour. Use one complete source starting at timestamp zero and its original frame rate. Trims, crops, gaps and extra tails require encoding.
- **Encode an edited picture.** In **Video & Export…**, choose **MP4 · H.264 / AAC** if enabled. On every platform, [OpenStudio checks the selected FFmpeg build](../Source/VideoExport.inc#L88-L115) for `libx264`, `libopenh264`, `h264_mf` or `h264_videotoolbox`, in that order. A listed encoder can still fail on the machine. If H.264 is unavailable or fails, choose MPEG-4 Part 2 in MP4 or lossless FFV1 in Matroska.
- **Check the output size and length.** [Encoded output](../Source/VideoExport.inc#L129-L148) supports up to 30 minutes at Full HD and 60 fps. Above Full HD, allow up to 60 seconds at 30 fps through 3840 × 2160 in either orientation. [Edited HDR10](../Source/VideoExport.inc#L191-L226) requires a compatible continuous source and lossless Matroska, up to Full HD, 30 fps and 60 seconds.
- **Audio only.** [MP3](../Source/AudioEngine.cpp#L76893-L76900) and [final sample-rate conversion](../Source/AudioEngine.cpp#L76647-L76668) use FFmpeg. Without it, export WAV at the project rate or use built-in Ogg Vorbis at that rate.
- **AAF.** All three use [Python 3.10 or later](../Source/SessionExchange.cpp#L95-L134). Review the [audio interchange limits](session-interchange.md). Render stems to preserve the sound of plug-ins, routing and automation. Send MIDI separately.

## Recording, instruments and plug-ins

The [core editor and mixer](../README.md#L67-L86) share recording, playback, timeline editing, MIDI, automation, built-in effects and offline rendering. Select the audio driver appropriate to the installation.

| Desktop build | Audio and interface requirements |
| --- | --- |
| [Windows x64](../.github/workflows/release.yml#L322-L330) | [WebView2 and Visual C++ runtime](../packaging/windows/OpenStudio.iss#L206-L217). [WASAPI, DirectSound and ASIO](../CMakeLists.txt#L932-L942). Custom builds can omit ASIO if the SDK is absent. Use the interface vendor's driver. |
| [Universal Mac](../.github/workflows/release.yml#L828-L835), Intel and Apple silicon, [macOS 12+](../CMakeLists.txt#L3-L16) | [WebKit, CoreAudio and CoreMIDI](../CMakeLists.txt#L995-L1010). Allow [microphone access](USER_MANUAL.md#macos-microphone-permission-recovery) for recording, including USB audio interfaces. Optional AI engines can require a newer OS or Apple silicon. |
| [Linux x86-64](../.github/workflows/release.yml#L1111-L1114) | [GTK 3, WebKitGTK 4.1 version 2.40+, ALSA and JACK](../CMakeLists.txt#L1017-L1027). PipeWire can provide JACK compatibility. [Experimental Linux ASIO](../CMakeLists.txt#L65-L77) is disabled by default and needs a special build and a native Linux driver. |

- **MIDI and controls.** [Reconnect checks](../Source/MIDIManager.cpp#L267-L317) run on all platforms. Windows also watches device notifications for quick reconnects. [CLAP uses the first compatible MIDI 1 or MPE port](midi-clap-review.md#L32-L36). MIDI 2 and independent port routing are unavailable. Under **Options > Keyboard, Mouse & Trackpad…**, check [independent keyboard and pointer profiles](input-profiles.md#L20-L33). The primary modifier normally uses Command on Mac and Control elsewhere.
- **Plug-in formats.** All three desktop builds enable [VST3 and LV2](../CMakeLists.txt#L913-L962) and support CLAP. [Mac CLAP scanning](../Source/CLAPPluginFormat.cpp#L1517-L1569) now treats a `.clap` directory as a single candidate and [reads the executable named by its property list](../Source/CLAPPluginFormat.cpp#L70-L123). Check that the plug-in matches the running architecture. [ARA](../CMakeLists.txt#L804-L811) needs an SDK-enabled build and compatible plug-in.
- **Older Mac projects.** [Audio Units are disabled on Mac in this working tree](../CMakeLists.txt#L943-L951). VST2 remains disabled everywhere. If a session uses Audio Units, open it in the earlier compatible app and render the affected tracks before changing builds. Keep a copy of the original project. A VST3 or CLAP version can have a different identity and settings.
- **Crash protection.** All three platforms [scan candidates separately](../Source/PluginManager.cpp#L1000-L1032) and offer [separate-process playback](../Source/IsolatedPlugin.cpp#L250-L322) for eligible plug-ins. In the plug-in browser, select [**Separate process (crash protection)**](../frontend/src/components/PluginBrowser.tsx#L1305-L1320), then reload the plug-in. Existing instances keep their current setting. Isolation adds latency, supports up to 32 active channels and excludes ARA. Check the individual plug-in and its editor before a recording session.
- **Pitch.** Monophonic editing works independently of [optional ONNX Runtime](../CMakeLists.txt#L472-L478). Basic Pitch polyphonic detection for audio-to-MIDI depends on it. Release jobs provision it on [Windows](../.github/workflows/release.yml#L262) and [Linux](../.github/workflows/release.yml#L945-L951). Check the particular Mac build. [Polyphonic correction remains unavailable](../Source/PolyResynthesizer.h).
- **Guitar.** Local NAM captures and cabinet impulse responses work independently of TONE3000 sign-in. Its browser sign-in uses a [local callback](../Source/MainComponent.cpp#L4147-L4159). [TONE3000 credentials](../Source/MainComponent.cpp#L2395-L2446) use DPAPI on Windows, Keychain on Mac and `secret-tool` with Secret Service on Linux.
- **Monitoring.** [Audio workers](../Source/RealtimeTrackExecutor.cpp#L359-L408) use different scheduling for Windows ASIO, CoreAudio workgroups and Linux CPUs. Try a larger buffer before tracking through multiple racks. [Four-rack monitoring trials](roadmap.md#L27-L44) missed deadlines at 16 and 64 samples on the tested Mac and Linux systems.

## Other optional AI tools

Open **AI Tools Setup** and check the specific model, accelerator and free memory before downloading. Use the [capacity estimates](local-ai-setup.md#L10-L15) for planning. A successful runtime installation alone cannot establish that a model fits.

| Tool | Platform differences and alternatives |
| --- | --- |
| Six-stem separation | On Windows, [native adapter discovery](../Source/WindowsGpuProbe.h) checks all physical GPUs, including hybrid laptops. CUDA setup also needs a working NVIDIA driver utility in the Windows system directory or the NVIDIA NVSMI folder in Program Files. Missing or unreadable drivers leave CPU separation available with a compatible runtime. Plan for 8 GiB RAM and a multicore CPU. The [Mac runtime download](USER_MANUAL.md#L4395-L4402) requires Apple silicon on macOS 14+. [GPU options](../tools/ai_runtime_probe.py#L650-L757) include CUDA on Windows or Linux, supported ROCm on Linux and Metal on compatible Macs. The [faster ROCm mode](../tools/stem_acceleration.py#L21-L38) requires specific Linux gfx1151 hardware and software. [DirectML cannot run RoFormer](../Source/StemSeparator.cpp#L3803-L3811). Use CPU when needed. [Disk-assisted long recordings and the post-update repair offer](releases/0.1.09.md#L29-L35) apply to supported Windows and Linux setups. |
| ACE-Step 1.5 XL Turbo, Stable Audio 3 Medium and MiniMax Music 3 | [Standard ACE-Step GPU setup](../Source/StemSeparator.cpp#L997-L1021) checks for 16 GiB RAM and 8 GiB compatible CUDA or ROCm GPU memory. [Apple silicon Original models](local-ai-setup.md#L80-L105) use Metal with separate memory checks. New [managed Mac Diffusers installs](../Source/MacDiffusersRuntime.h#L9-L14) require Apple silicon and macOS 14+. [INT8 variants require NVIDIA CUDA](../Source/StemSeparator.cpp#L2395-L2433). Optional Stable Audio Original compilation targets a Windows RTX 4080. |
| ACE Music V1 Flash | [Managed setup](../tools/ace_music_install.py) accepts supported NVIDIA GPUs on Windows or Linux x86-64, Linux ROCm or Apple silicon. A single Linux gfx1151 GPU gets a [shared-memory and ROCm 7.2 check](ace-music-flash.md#linux-shared-gpu-memory). [Automatic connector Python installation](../Source/AceFlashPython.h#L125-L131) is limited to Windows x64. Elsewhere use the [AI runtime or Python 3.10+](USER_MANUAL.md#L4590-L4603). |
| Local Assistant | Uses an installed Ollama model through a [local connection on port 11434](../Source/LocalAssistant.cpp#L55-L65). The editor remains usable without the service. |

## Collaboration, updates and support

**Sharing placements on one computer.** On any of the three desktops, open the same project in two instances and stop playback. Under **View > Project Versions & Review…**, use [**Shared placement session · local prototype**](../frontend/src/components/CollaborationPanel.tsx#L36-L65). Host selected placements and save a private invitation for the other instance. Treat the invitation like a password. Review changes to marker labels, times and selected audio-clip positions before choosing **Apply reviewed placements locally**. Save separate copies to avoid overwriting each other's work.

The [local TLS service](../Source/CollaborationPrototype.cpp#L43-L71) needs Python 3.11 or later with `ssl`, `sqlite3` and `wave`. Windows creates an [account-private localhost certificate](../Source/WindowsCollaborationIdentity.h) with CNG and Crypt32. DPAPI protects the private key for the current user. Resuming a retained room uses its existing certificate and key. No system trust or firewall change is required. Mac and Linux hosts also need [`/usr/bin/openssl`](../tools/collaboration_private.py) and access to the Keychain or Secret Service listed above. The service listens on this computer only. It does not stream live audio or merge arrangements automatically. For another computer, collect the media and include rendered stems.

**Updates.** Use **Help > Check for Updates…** in eligible release builds. [Standalone installers](../Source/AppUpdater.cpp#L291-L307) use Windows EXE, Mac DMG or Linux AppImage. [Automatic replacement](../Source/UpdateInstaller.cpp#L295-L305) on Mac and Linux requires a user-owned app or AppImage in a writable, trusted folder. Otherwise install manually. [Microsoft Store](../Source/AppUpdater.cpp#L43-L51), [Snap and native Linux packages](../Source/AppUpdater.cpp#L119-L130) follow their respective store or package manager. Debug builds disable installer updates.

**Diagnostics.** Close the DAW and launch [OpenStudio Support](offline-support.md) separately on any desktop. Review the archive before sharing it. [Windows crash dumps](../Source/CrashDiagnostics.cpp#L204-L269) use platform-specific helpers. On Mac, [copy the companion app separately](../packaging/macos/Start%20Here.txt#L18-L24) when updating it.
