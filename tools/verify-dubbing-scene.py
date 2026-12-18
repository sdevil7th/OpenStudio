"""Exercise the offline DAW and independently decode a three-minute, two-speaker dub."""
import argparse
import array
import json
import math
from pathlib import Path
import subprocess
import wave


def run(*args):
    return subprocess.run(list(map(str, args)), check=True, capture_output=True).stdout


def write_tone(path, hz, seconds):
    with wave.open(str(path), "wb") as audio:
        audio.setparams((1, 2, 48000, 0, "NONE", "uncompressed"))
        second = array.array("h", (round(2000 * math.sin(2*math.pi*hz*i/48000)) for i in range(48000)))
        for _ in range(seconds):
            audio.writeframes(second.tobytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", default="build/OpenStudio_artefacts/Debug/OpenStudio.exe")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    app, root = Path(args.app).resolve(), Path(args.output).resolve()
    root.mkdir(parents=True, exist_ok=False)
    ffmpeg = next(app.parent.rglob("ffmpeg.exe"))
    picture = root / "station.mkv"
    run(ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=160x90:r=5:d=180", "-c:v", "ffv1", picture)
    clips = []
    def clip(cid, track, hz, start, length, role):
        f = root / (str(hz)+".wav")
        if not f.exists():
            write_tone(f, hz, math.ceil(length))
        item = dict(clipId=cid, trackId=track, filePath=str(f), start=start, offset=0, duration=length, role=role)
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
    plan = dict(parent=str(root),name="delivery",start=0,end=180,format="mkv",pictureMode="encode",fpsNumerator=5,
                fpsDenominator=1,width=160,height=90,pictures=[meta],stems=[],subtitles=srt,captionScope="en",
                sidecars=[dict(scope="fr",text=second)],audioLanguage="en",deliveryItems=[mira,ravi,late,bed])
    fixture, report = root/"fixture.json", root/"native.json"
    fixture.write_text(json.dumps(dict(clips=clips,plan=plan)),encoding="utf-8")
    run(app,"--dubbing-scene-headless","--fixture",fixture,"--report",report)
    native = json.loads(report.read_text(encoding="utf-8-sig"))
    assert native.get("overallPass") and native.get("checkedReplacement") and native.get("scopedPreviewReleased"), native
    delivered = root/"delivery"
    manifest = json.loads((delivered/"delivery.json").read_text(encoding="utf-8-sig"))
    assert manifest["frameCount"]==900 and manifest["audioLanguage"]=="en"
    assert manifest["includedItems"]==plan["deliveryItems"] and set(manifest["subtitleFiles"])=={"subtitles.srt","subtitles-fr.srt"}
    for name, expected in [("subtitles.srt",srt),("subtitles-fr.srt",second)]:
        assert (delivered/name).read_text(encoding="utf-8-sig")==expected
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
    (root/"decoded.json").write_text(json.dumps(dict(status="pass",files=diagnostics,subjectiveQuality="not_asserted"),indent=2),encoding="utf-8")
    print(json.dumps(diagnostics))


if __name__ == "__main__":
    main()
