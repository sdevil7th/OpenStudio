"""Exercise the offline DAW and independently decode a three-minute, two-speaker dub."""
import argparse
import array
from fractions import Fraction
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import wave


def run(*args, env=None):
    return subprocess.run(list(map(str, args)), check=True, capture_output=True, env=env).stdout


def media_tool(parser, name, path):
    if path is None:
        parser.error(f"{name} was not found. Pass --ffmpeg /path/to/ffmpeg and keep FFprobe beside it or on PATH.")
    # Keep the selected directory, even when both executables are symlinks.
    path = Path(path).expanduser().absolute()
    try:
        version = subprocess.run([str(path), "-version"], check=True, capture_output=True, timeout=15)
    except (OSError, subprocess.SubprocessError) as error:
        parser.error(f"Cannot run {name} at {path} ({error})")
    if not version.stdout.lower().startswith(name.lower().encode() + b" version "):
        parser.error(f"Expected {name} at {path}. Check the executable path.")
    return path


def probe_movie(ffprobe, path):
    # Count decoded frames and inspect the source streams before any downmix
    # or rate conversion in the independent audio checks.
    info = json.loads(run(ffprobe, "-v", "error", "-count_frames", "-show_entries",
                          "stream=codec_type,start_time,nb_read_frames,width,height,avg_frame_rate,"
                          "sample_rate,channels:format=duration", "-of", "json", path))
    streams = info["streams"]
    tracks = {s["codec_type"]: s for s in streams}
    assert len(streams) == 2 and tracks.keys() == {"audio", "video"}, info
    audio, video = tracks["audio"], tracks["video"]
    assert int(audio["sample_rate"]) == 48000 and audio["channels"] == 2, info
    assert (video["width"], video["height"]) == (160, 90), info
    assert int(video["nb_read_frames"]) == 900 and Fraction(video["avg_frame_rate"]) == 5, info
    assert all(math.isclose(float(s["start_time"]), 0, abs_tol=.001) for s in streams), info
    assert math.isclose(float(info["format"]["duration"]), 180, abs_tol=.001), info
    return info


def write_tone(path, hz, seconds):
    with wave.open(str(path), "wb") as audio:
        audio.setparams((1, 2, 48000, 0, "NONE", "uncompressed"))
        second = array.array("h", (round(2000 * math.sin(2*math.pi*hz*i/48000)) for i in range(48000)))
        for _ in range(seconds):
            audio.writeframes(second.tobytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", default="build/OpenStudio_artefacts/Debug/OpenStudio.exe",
                        help="OpenStudio executable (inside Contents/MacOS on macOS)")
    parser.add_argument("--ffmpeg", type=Path, help="FFmpeg executable (default: bundled on Windows, PATH elsewhere)")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    if not __debug__:
        parser.error("Run without Python optimization so that the fixture assertions execute.")
    app, root = Path(args.app).expanduser().resolve(), Path(args.output).expanduser().absolute()
    if not app.is_file() or not os.access(app, os.X_OK):
        parser.error(f"--app must point to the OpenStudio executable. Cannot run {app}")
    ffmpeg = args.ffmpeg
    if ffmpeg is None:
        if os.name == "nt":
            ffmpeg = next((file for file in app.parent.rglob("ffmpeg.exe") if file.is_file()), None)
        else:
            ffmpeg = shutil.which("ffmpeg")
    ffmpeg = media_tool(parser, "FFmpeg", ffmpeg)
    sibling = ffmpeg.with_name("ffprobe.exe" if os.name == "nt" else "ffprobe")
    ffprobe = media_tool(parser, "FFprobe", sibling if sibling.is_file() else shutil.which("ffprobe"))
    app_env = {**os.environ, "PATH": str(ffmpeg.parent) + os.pathsep + os.environ.get("PATH", "")}
    try:
        root.mkdir(parents=True, exist_ok=False)
    except OSError as error:
        parser.error(f"Choose a new output directory ({error})")
    picture = root / "station.mkv"
    run(ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=160x90:r=5:d=180", "-c:v", "ffv1", picture)
    # JUCE reports whole seconds on Linux. Make this synthetic source's
    # timestamp exactly representable on all three platforms.
    stamp = picture.stat().st_mtime_ns // 1_000_000_000
    os.utime(picture, (stamp, stamp))
    clips = []
    def clip(cid, track, hz, start, length, role):
        f = root / (str(hz)+".wav")
        if not f.exists():
            write_tone(f, hz, math.ceil(length))
        item = dict(clipId=cid, trackId=track, filePath=str(f), start=start, offset=0, duration=length, role=role)
        if role == "dialogue":
            item["sourceSha256"] = hashlib.sha256(f.read_bytes()).hexdigest()
        clips.append(item)
        return item

    old = clip("mira", "actors", 620, 15, 2, "superseded")
    mira = clip("mira", "actors", 720, 15, 1.5, "dialogue")
    mira["expected"] = dict(filePath=old["filePath"], startTime=old["start"], duration=old["duration"], offset=old["offset"])
    ravi = clip("ravi", "actors", 880, 16, 2, "dialogue")
    late = clip("ravi-again", "actors", 880, 145, 1, "dialogue")
    clip("other-language", "actors", 1100, 15, 3, "other")
    clip("original", "camera", 1260, 15, 3, "original")
    bed = clip("bed", "effects", 240, 2, 178, "bed")
    srt = "1\n00:00:15,000 --> 00:00:16,500\nMeet Mira at the station.\n\n2\n00:00:16,000 --> 00:00:18,000\nWhich platform?\n\n3\n00:02:25,000 --> 00:02:26,000\nHere.\n"
    second = "1\n00:00:15,000 --> 00:00:16,500\nRetrouve Mira a la gare.\n"
    meta = dict(filePath=str(picture),sourceBytes=picture.stat().st_size,sourceModified=picture.stat().st_mtime_ns//1000000,
                videoStream=0,width=160,height=90,start=0,offset=0,duration=180,startTimestamp=0,sourceDuration=180)
    private_line = "Private draft excluded from the deliverable"
    plan = dict(parent=str(root),name="delivery",start=0,end=180,format="mkv",pictureMode="encode",fpsNumerator=5,
                fpsDenominator=1,width=160,height=90,pictures=[meta],stems=[],subtitles=srt,captionScope="en",
                partialPreview=True,missingLines=[private_line],
                sidecars=[dict(scope="fr",text=second)],audioLanguage="en",deliveryItems=[mira,ravi,late,bed])
    fixture, report = root/"fixture.json", root/"native.json"
    changed_hash = hashlib.sha256(Path(old["filePath"]).read_bytes()).hexdigest()
    fixture.write_text(json.dumps(dict(clips=clips,plan=plan,changedSourceSha256=changed_hash)),encoding="utf-8")
    run(app,"--dubbing-scene-headless","--fixture",fixture,"--report",report,env=app_env)
    native = json.loads(report.read_text(encoding="utf-8-sig"))
    assert native.get("overallPass") and native.get("checkedReplacement") and native.get("scopedPreviewReleased"), native
    assert native.get("rejectedChangedSources") == 3, native
    delivered = root/"delivery"
    manifest = json.loads((delivered/"delivery.json").read_text(encoding="utf-8-sig"))
    # Diagnostics next to the WAV can contain absolute paths even when the
    # manifest is clean. Check every entry in the actual published folder.
    assert {entry.name for entry in delivered.iterdir()} == {
        "video.mkv", "mix.wav", "subtitles.srt", "subtitles-fr.srt", "delivery.json"
    }
    assert manifest["frameCount"]==900 and manifest["audioLanguage"]=="en"
    public_items = [{key: item[key] for key in ("role", "start", "offset", "duration")} for item in plan["deliveryItems"]]
    assert manifest["includedItems"] == public_items and set(manifest["subtitleFiles"]) == {"subtitles.srt", "subtitles-fr.srt"}
    assert manifest["partialPreview"] and manifest["missingLineCount"] == 1
    assert "missingLines" not in manifest and private_line not in str(manifest)
    assert all(field not in str(manifest) for field in ("filePath", "sourceSha256", str(root), mira["sourceSha256"]))
    for name, expected in [("subtitles.srt",srt),("subtitles-fr.srt",second)]:
        assert (delivered/name).read_text(encoding="utf-8-sig")==expected
    movie = probe_movie(ffprobe, delivered/"video.mkv")
    diagnostics = {}
    for name in ["mix.wav","video.mkv"]:
        raw = run(ffmpeg,"-v","error","-i",delivered/name,"-map","0:a:0","-ar","48000","-ac","1","-f","f32le","-")
        samples=array.array("f");samples.frombytes(raw)
        assert len(samples)==180*48000
        def magnitude(t, hz):
            segment=samples[round(t*48000):round(t*48000)+4800]
            w=2*math.pi*hz/48000
            return abs(sum(v*complex(math.cos(w*i),math.sin(w*i)) for i,v in enumerate(segment)))*2/len(segment)
        bed_level=magnitude(5,240)
        assert .015 < bed_level < .12
        for t,active in [(1,[]),(5,[240]),(15.2,[240,720]),(16.2,[240,720,880]),(16.8,[240,880]),(20,[240]),(145.2,[240,880])]:
            for hz in [240,620,720,880,1100,1260]:
                measured=magnitude(t,hz)
                if hz in active:
                    assert abs(measured-bed_level)<bed_level*.025,(name,t,hz,measured,bed_level)
                else:
                    assert measured<bed_level*.005,(name,t,hz,measured)
        diagnostics[name]=dict(samples=len(samples),bedAmplitude=bed_level)
    result = dict(status="pass", files=diagnostics, movie=movie,
                  subjectiveQuality="not_asserted", physicalSync="not_asserted")
    (root/"decoded.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(diagnostics))


if __name__ == "__main__":
    main()
