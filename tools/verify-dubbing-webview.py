"""Exercise the packaged Windows editor with a real WebView2 and JUCE bridge, without a debugger connection."""
import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def finish_phase(path, return_code, timed_out=False):
    try:
        report = read_json(path) if path.is_file() else {}
        if not isinstance(report, dict):
            raise ValueError("Expected an object")
    except (ValueError, UnicodeError):
        report = {"error": "The WebView wrote an invalid review report."}
    report["uiChecksPassed"] = report.get("pass") is True
    report["nativeExitCode"] = return_code
    report["timedOut"] = timed_out
    report["pass"] = report["uiChecksPassed"] and return_code == 0 and not timed_out
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def stage_runtime(app, target):
    for pattern in ("*.dll", "OpenStudio.exe", "OpenStudioCrashReporter.exe", "OpenStudioSupport.exe",
                    "OpenStudio.build-*.json", "OpenStudio.version", "ffmpeg.exe", "ffprobe.exe"):
        for source in app.parent.glob(pattern):
            shutil.copy2(source, target / source.name)
    ui = target / "webui"
    shutil.copytree(app.parent / "webui", ui)
    for folder in ("scripts", "presets"):
        if (app.parent / folder).is_dir():
            shutil.copytree(app.parent / folder, target / folder)
    index = ui / "index.html"
    html = index.read_text(encoding="utf-8")
    if "</body>" not in html:
        raise RuntimeError("The packaged WebView entry point is missing.")
    index.write_text(html.replace("</body>", '<script type="module" src="./dubbing-review.js"></script></body>'), encoding="utf-8")
    shutil.copy2(Path(__file__).with_name("dubbing-webview-review.mjs"), ui / "dubbing-review.js")
    return ui


def verify_audio(output, ffmpeg, clip):
    import numpy as np

    def pcm(path):
        raw = subprocess.check_output([str(ffmpeg), "-v", "error", "-i", str(path), "-map", "0:a:0",
                                       "-ac", "1", "-ar", "48000", "-f", "f32le", "-"])
        return np.frombuffer(raw, dtype="<f4").astype("float64")

    start, offset, count = [round(48000 * clip[k]) for k in ("start", "offset", "duration")]
    expected = pcm(clip["filePath"])[offset:offset + count]
    manifest = read_json(output / "delivery" / "delivery.json")
    assert manifest["frameCount"] == 60 and manifest["audioLanguage"] == "en-us", manifest
    caption = (output / "delivery" / "subtitles.srt").read_text(encoding="utf-8-sig")
    assert "00:00:02,000 --> 00:00:10,000" in caption and "Meet Mira at the station." in caption, caption
    correlations = {}
    for name in ("mix.wav", "video.mkv"):
        audio = pcm(output / "delivery" / name)
        assert len(audio) == 12 * 48000 and len(expected) >= 4800
        assert np.max(np.abs(audio[:start - 32])) < .0001 and np.max(np.abs(audio[start + count + 32:])) < .0001
        window = audio[start:start + len(expected)]
        score = float(np.dot(window, expected) / (np.linalg.norm(window) * np.linalg.norm(expected)))
        assert score > .97, (name, score)
        correlations[name] = score
    return correlations


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", default="build/OpenStudio_artefacts/Debug/OpenStudio.exe")
    parser.add_argument("--output", required=True)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--spotting", action="store_true", help="Also exercise the installed local English transcription model.")
    modes.add_argument("--indic-only", action="store_true", help="Exercise Indic narration and microphone discovery in the isolated native WebView.")
    args = parser.parse_args()
    app, output = Path(args.app).resolve(strict=True), Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=False)
    ffmpeg = app.parent / "ffmpeg.exe"
    if not args.indic_only:
        subprocess.run([str(ffmpeg), "-v", "error", "-f", "lavfi", "-i", "color=s=160x90:r=5:d=12",
                        "-c:v", "ffv1", str(output / "picture.mkv")], check=True)
    # This temporary sibling runtime has its own entry page. The user's Debug app and built web assets stay intact.
    with tempfile.TemporaryDirectory(prefix="openstudio-dub-webview-", ignore_cleanup_errors=True) as staging:
        target = Path(staging)
        ui = stage_runtime(app, target)
        asset, = (ui / "assets").glob("NativeBridge-*.js")
        phases = ["indic"] if args.indic_only else ["edit", "recall"]
        if args.spotting:
            phases.append("spot")
        for phase in phases:
            if phase == "spot":
                reads = read_json(output / "edit.json")["readings"]
                subprocess.run([str(ffmpeg), "-v", "error", "-i", str(output / "picture.mkv"), "-i", reads[0], "-i", reads[1],
                    "-filter_complex", "[1:a]aresample=48000,aformat=channel_layouts=mono,adelay=1000,apad=whole_dur=12[l];"
                    "[2:a]aresample=48000,aformat=channel_layouts=mono,adelay=1600,apad=whole_dur=12[r];"
                    "[l][r]join=inputs=2:channel_layout=stereo[stereo]", "-map", "0:v:0", "-map", "[stereo]",
                    "-t", "12", "-c:v", "copy", "-c:a", "pcm_s16le", str(output / "microphones.mkv")], check=True)
            settings = dict(phase=phase, directory=output.as_posix(), bridgeAsset=asset.name)
            (ui / "dubbing-review.json").write_text(json.dumps(settings), encoding="utf-8")
            env = dict(os.environ, OPENSTUDIO_FORCE_PACKAGED_UI="1", WEBVIEW2_USER_DATA_FOLDER=str(target / ("profile-" + phase)))
            env.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)
            startup = subprocess.STARTUPINFO()
            startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            startup.wShowWindow = 0
            # Spotting includes model load, a second native import and restoration of both project tabs.
            timeout = 210 if phase == "spot" else 140
            report_path = output / (phase + ".json")
            try:
                completed = subprocess.run([str(target / app.name), "--ui-performance-review", "--isolated-production-review", "--report", str(output / (phase+"-app.json"))],
                                           cwd=target, env=env, startupinfo=startup, timeout=timeout)
            except subprocess.TimeoutExpired:
                finish_phase(report_path, None, timed_out=True)
                raise
            report = finish_phase(report_path, completed.returncode)
            if not report.get("pass"):
                raise RuntimeError(f"{phase} failed (exit 0x{completed.returncode & 0xffffffff:08X}, "
                                   f"UI checks passed: {report['uiChecksPassed']}). See {report_path}")
            if phase == "spot":
                snapshots = (output / "production-data" / "Recovery").glob("*/*/snapshot.osproj.recovery-*.osproj")
                recovered = {read_json(path)["projectPersistentId"] for path in snapshots}
                assert len(recovered) >= 2, "Both departing tabs must have real isolated project recovery copies."
    if args.indic_only:
        print(json.dumps(read_json(output / "indic.json")))
        return
    result = {"pass": True, "correlations": verify_audio(output, ffmpeg, read_json(output / "edit.json")["clip"]),
              "subjectiveQuality": "not_asserted", "physicalSync": "not_asserted"}
    (output / "decoded.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
