# Windows FFmpeg Runtime

OpenStudio invokes FFmpeg as a separate process on Windows. It does not link
FFmpeg libraries into the application. The distributed runtime is owned and
built by OpenStudio so its binaries, enabled components, notices, and complete
corresponding source can be traced as one unit.

## Distribution contract

- `thirdparty/ffmpeg/source-lock.json` pins every upstream source archive, the
  cross-toolchain, build tools, licenses, and SHA-256 digests.
- `tools/build-windows-ffmpeg-runtime.sh` builds a Windows x86-64 UCRT shared
  runtime with dependency autodetection, GPL, non-free, version-3-only, and
  networking disabled.
- The only explicitly enabled external libraries are LAME, libogg, and
  libvorbis. Their exact sources and licenses are part of the source lock and
  companion source archive.
- `runtime-manifest.json` records every shipped executable, DLL, and license
  file with its size and SHA-256 digest.
- `thirdparty/ffmpeg/runtime-lock.json` pins an immutable GitHub runtime release,
  both asset digests, and the expected runtime/source manifests.
- `tools/setup-ffmpeg.ps1`, CMake, and release bundle validation independently
  reject missing, substituted, or stale runtime files.

The runtime's complete corresponding-source ZIP contains the original source
archives, the LAME Windows-export patch, the exact build/test scripts, source
lock, generated FFmpeg configuration, build information, and license material.
The source ZIP is published beside the runtime ZIP and is copied beside every
Windows OpenStudio installer that distributes that runtime.

## Capability gate

`.github/workflows/ffmpeg-runtime.yml` builds on a pinned Linux image and tests
the result on a real Windows runner. The test gate covers:

- required codec/filter discovery;
- MP3 and OGG encode/decode;
- WAV, AIFF, and FLAC conversion;
- sample-rate conversion;
- tempo and pitch-filter execution;
- video audio and frame extraction;
- bundled FFprobe metadata and Windows Media Foundation software H.264/AAC
  encoding, including 1080p60 High-profile output and decoding;
- Unicode and space-containing paths;
- expected failures for corrupt input and video without audio.

These are deterministic functional checks. They do not assert subjective audio
quality; release listening tests remain required where a change can affect
perceived output.

## Edited H.264 in the development checkout

After `b553971`, Windows, macOS and Linux use the same FFmpeg capability check.
Open **View → Video & Export…**. In **Export video**, choose **Encode edited
picture** and **MP4 · H.264 / AAC**. If the choice is unavailable, check
FFmpeg and FFprobe in the app's search path. The app checks the encoder list in
order for `libx264`, `libopenh264`, `h264_mf` and `h264_videotoolbox`. It records
the selected encoder in the delivery report. A listed encoder may still require
additional system media components. Failed encodes report the error. Choose
MPEG-4 Part 2 or FFV1 explicitly to change format. Original-picture MP4 copy
does not require an encoder.

## Bundled FFprobe and edited H.264 (November 17)

The source lock describes `8.0.1-openstudio.2`. It enables FFprobe and FFmpeg's
`h264_mf` encoder, backed by Windows Media Foundation. OpenStudio explicitly uses
software encoding (`-hw_encoding 0`), numeric High profile, NV12 and no B frames.
The bitrate follows canvas size and frame rate within 2–30 Mbit/s. No additional
H.264 encoder library, GPL mode or model download is introduced. Windows media
components are still required; a failed encoder reports an error instead of
silently substituting MPEG-4. This published runtime qualifies only the Windows package.

Published executable/DLL payload: **28,411,392 bytes (27.10 MiB)** including the
195,072-byte FFprobe executable. This is **342 KiB / 1.25%** above the previous
runtime. The compressed runtime is about **11.47 MiB**; native packaging rejects
executable/DLL payloads above 36 MiB. Build tools and corresponding source are
separate from the application payload.

`tools/build-windows-ffmpeg-runtime-native.py` supplies a native Windows build
using Git Bash and hash-pinned portable LLVM-MinGW, NASM, make and pkgconf. It
does not install tools globally or modify system PATH. It verifies the same
media source archives, builds the shared runtime and packages complete source.
The original Linux cross-build workflow remains the release path.

The [published runtime release](https://github.com/sdevil7th/OpenStudio/releases/tag/ffmpeg-runtime-v8.0.1-openstudio.2)
was built from runtime-only commit `55075bf9`, including reviewed release notes.
The [tagged workflow](https://github.com/sdevil7th/OpenStudio/actions/runs/44131686188)
passed build, corresponding-source rebuild, Windows conversion checks and publication.
Both downloaded archives, their checksum list, all manifest files and the upstream
archives inside the source ZIP were verified before updating `runtime-lock.json`.
The previous `.1` tag/assets remain unchanged. The public app release is still
`v0.1.09`; publishing this runtime did not publish an application or change its feed.

`development-runtime-lock.json` retains the earlier native Windows build as local
development evidence (27.15 MiB); it is not the published Linux-cross-built asset.
Setup and CMake prefer the published pin when both have the same runtime version.
`tools/setup-ffmpeg.ps1 -Development` uses a candidate only for a different version
with local files present; otherwise it installs the published runtime. Setup and
CMake verify manifest and file hashes. Non-Debug builds continue to reject
unpublished candidates and published runtimes without the required capabilities.
Never replace an old tag or copy an untracked system probe into an installer.

The actual-video acceptance pass restricts PATH so neither FFmpeg nor FFprobe can
come from the system installation. See [evidence and remaining qualification](testing.md#bundled-ffprobe-and-edited-h264-november-17-2026).
The [November 17 CI run](testing.md#runtime-publication-and-installed-release-qualification-november-17-2026)
passed installation, startup, native export and uninstall. Its WebView UI
connection failed three times. On November 18, the supplied movie passed the
interactive import, edit and delivery checks in a privately registered Windows
package and the extracted desktop installer. Public Store servicing,
per-machine desktop upgrades and physical picture/sound sync remain separate
release checks. See the [Windows verification record](testing.md#november-18-video-and-dubbing-verification).

## Updating the runtime

1. Create a new runtime version. Never move or replace an existing
   `ffmpeg-runtime-v*` tag.
2. Update source/toolchain pins and any reviewed patches.
3. Run the dedicated workflow and require its Windows capability job to pass.
4. Tag the tested commit. The workflow publishes the runtime, complete source,
   and checksum list as an immutable GitHub release.
5. Update `runtime-lock.json` with the published asset and manifest digests.
6. Run `tools/setup-ffmpeg.ps1`, the Windows application build, runtime bundle
   validation, and the release smoke checklist.

macOS and Linux releases do not redistribute this Windows runtime. They use an
optional system FFmpeg and must fail only the requested FFmpeg-backed operation
when it is unavailable.
