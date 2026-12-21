#!/usr/bin/env bash
# Verification only. Never stage these tools in the app, DMG or an artifact.
# Martin Riedl's signed FFmpeg 9.1 macOS builds (GPL v3 or later):
# https://ffmpeg.martin-riedl.de/  (Releases, not snapshots)
# At an update, compare both downloads with their adjacent .zip.sha256 files,
# verify the Developer ID and check -L and -buildconf on both architectures.
set -euo pipefail

: "${RUNNER_TEMP:?Set RUNNER_TEMP to the isolated test directory}"
: "${GITHUB_PATH:?Missing Actions path file}"
arch="$(uname -m)"
case "$arch" in
  arm64)
    release=arm64/1795207104_9.1
    encoder_sha=1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1
    probe_sha=6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd
    ;;
  x86_64)
    release=amd64/1795212433_9.1
    encoder_sha=35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e
    probe_sha=41ca7b7cba7992e33f1da3f1bf54db8ec103a4d387b1bfac3162062e8b1074ad
    ;;
  *) echo "Unsupported macOS verification architecture: $arch" >&2; exit 1 ;;
esac

root="$(mktemp -d "$RUNNER_TEMP/openstudio-ffmpeg.XXXXXXXX")"
cd "$root"
mkdir bin
for tool in ffmpeg ffprobe; do
  sha=$encoder_sha
  if [[ "$tool" == ffprobe ]]; then sha=$probe_sha; fi
  curl --fail --location --silent --show-error --retry 3 --max-time 180 \
    "https://ffmpeg.martin-riedl.de/download/macos/$release/$tool.zip" --output "$tool.zip"
  printf '%s  %s.zip\n' "$sha" "$tool" | shasum -a 256 -c -
  unzip -p "$tool.zip" "$tool" > "$tool"
  chmod 700 "$tool"
  lipo "$tool" -verify_arch "$arch"
  codesign --verify --strict \
    -R="anchor apple generic and certificate leaf[subject.OU] = \"KU3N25YGLU\" and identifier \"$tool\"" "$tool"
  # Exercise the same symlinked PATH lookup that package managers provide.
  ln -s "../$tool" "bin/$tool"
  config="$("bin/$tool" -buildconf 2>&1)"
  [[ "$config" != *--enable-nonfree* ]] || { echo "Unexpected nonfree build of $tool" >&2; exit 1; }
  "bin/$tool" -version
done

bin/ffmpeg -v error -nostdin -f lavfi -i 'sine=frequency=395:sample_rate=48000:duration=0.12' \
  -c:a libmp3lame test.mp3
stream="$(bin/ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,sample_rate \
  -of csv=p=0 test.mp3)"
[[ "$stream" == "mp3,48000" ]] || { echo "Unexpected audio stream: $stream" >&2; exit 1; }
printf '%s\n' "$root/bin" >> "$GITHUB_PATH"
