"""Produce a numbered SDR/PCM fixture and independently decode a one-minute edit."""
import argparse
import json
import subprocess
import wave
from fractions import Fraction
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def fixture(folder, ffmpeg):
    movie = folder / "numbered.mkv"
    if movie.exists():
        raise FileExistsError(movie)
    rng = np.random.default_rng(2801)
    # Low-pass independent stereo noise gives each audio window a unique correlation peak.
    noise = rng.integers(-11000, 11001, (62 * 48000 + 3, 2), dtype=np.int32)
    pcm = ((noise[:-3] + 3*noise[1:-2] + 3*noise[2:-1] + noise[3:]) // 8).astype("<i2")
    wav = folder / "source-pcm.wav"
    with wave.open(str(wav), "wb") as f:
        f.setparams((2, 2, 48000, len(pcm), "NONE", "not compressed"))
        f.writeframes(pcm.tobytes())
    command = [ffmpeg, "-v", "error", "-n", "-f", "rawvideo", "-pixel_format", "rgb24",
               "-video_size", "320x180", "-framerate", "30", "-i", "pipe:0", "-i", str(wav),
               "-threads", "2", "-filter_threads", "1", "-c:v", "ffv1", "-pix_fmt", "yuv420p",
               "-c:a", "pcm_s16le", str(movie)]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as ff:
        for index in range(62 * 30):
            frame = Image.new("RGB", (320, 180), (125, 12, 18))
            draw = ImageDraw.Draw(frame)
            draw.rectangle((32, 18, 287, 161), fill=(38, 165, 92))
            draw.text((130, 29), f"{index:04d}", fill=(255, 255, 255))
            for bit in range(11):
                shade = 225 if index & (1 << bit) else 28
                draw.rectangle((46+bit*21, 70, 63+bit*21, 109), fill=(shade,)*3)
            ff.stdin.write(frame.tobytes())
        ff.stdin.close()
        if ff.wait():
            raise RuntimeError("Fixture encoder failed.")


def decode(folder, ffmpeg, ffprobe):
    measurements = json.loads((folder / "minute-storage.json").read_text(encoding="utf8"))
    package = Path(measurements["delivered"])
    movie = package / "video.mp4"
    streams = json.loads(subprocess.check_output([ffprobe, "-v", "error", "-show_streams", "-of", "json", movie]))["streams"]
    video = next(s for s in streams if s["codec_type"] == "video")
    audio = next(s for s in streams if s["codec_type"] == "audio")
    assert [video["width"], video["height"]] == measurements["canvas"]
    assert video["codec_name"] == "h264" and video["profile"] == "High" and video["avg_frame_rate"] == "30/1"
    assert audio["codec_name"] == "aac" and int(audio["sample_rate"]) == 48000 and audio["channels"] == 2
    packets=json.loads(subprocess.check_output([ffprobe,"-v","error","-select_streams","v:0",
        "-show_entries","packet=pts","-of","json",movie]))["packets"]
    pts=sorted(int(packet["pts"]) for packet in packets)
    time_base=Fraction(video["time_base"])
    assert len(pts)==1800 and all(timestamp*time_base==Fraction(i,30) for i,timestamp in enumerate(pts))
    assert Fraction(audio["start_time"])==0
    # Decode once; reducing each finished canvas preserves visible numbers, bars and crop edges.
    images = subprocess.check_output([ffmpeg, "-v", "error", "-threads", "2", "-filter_threads", "1",
                    "-i", movie, "-an", "-vf", "scale=160:90:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
    frames = np.frombuffer(images, np.uint8).reshape(-1, 90, 160, 3)
    assert len(frames) == 1800 and frames[:30].max() < 9 and frames[-30:].max() < 9
    numbered = frames[30:-30]
    # Native crop retains [32, 288) x [18, 162). Sample each bar centre in the final canvas.
    xs = np.rint((54 + np.arange(11)*21 - 32) * 160/256).astype(int)
    values = numbered[:, 45, xs].mean(axis=-1)
    assert np.all((values < 65) | (values > 175))
    indices = (values > 128).astype(int) @ (1 << np.arange(11))
    desired=np.arange(60,1800)
    wrong=np.flatnonzero(indices!=desired)
    assert np.all(numbered[:, 2, 2, 1] > 130) and np.all(numbered[:, -3, -3, 0] < 75)

    def floating(file):
        data = subprocess.check_output([ffmpeg, "-v", "error", "-i", file, "-map", "0:a:0", "-c:a", "pcm_f32le", "-f", "f32le", "-"])
        return np.frombuffer(data, "<f4").reshape(-1, 2)

    mix, mux, source = floating(package / "mix.wav"), floating(movie), floating(Path(measurements["source"]).with_name("source-pcm.wav"))
    expected = np.zeros((60*48000, 2), np.float32)
    expected[48000:-48000] = source[2*48000:60*48000]
    assert mix.shape == expected.shape and np.array_equal(mix, expected)
    assert len(mix) <= len(mux) < len(mix)+1024
    anchors = []
    length, search = 8192, 1024
    for start in (48000, 30*48000, 59*48000-length):
        ref = mix[start:start+length, 0].astype(np.float64)
        window = mux[start-search:start+length+search, 0].astype(np.float64)
        lag = int(np.argmax(np.correlate(window, ref, mode="valid"))) - search
        correlation = float(np.corrcoef(ref, mux[start:start+length, 0])[0, 1])
        assert lag == 0 and correlation > .85, (start, lag, correlation)
        anchors.append(dict(sample=start,lag=lag,correlation=correlation))
    result = dict(passAll=not len(wrong),canvas=measurements["canvas"],codec="H.264 High",frames=len(frames),presentationTimesChecked=len(pts),
                  blackFrames=60,decodedNumberedFrames=len(indices),wrongPictures=len(wrong),
                  firstWrong=[dict(outputFrame=int(i+30),wanted=int(desired[i]),decoded=int(indices[i])) for i in wrong[:12]],
                  sourceFrameRange=[int(indices[0]), int(indices[-1])],
                  mixFrames=len(mix), sampleRate=48000, exactStereoSamples=True, aacEndPadding=len(mux)-len(mix), anchors=anchors)
    (folder/"decoded-minute.json").write_text(json.dumps(result, indent=2))
    print(json.dumps(result))
    if len(wrong):
        raise SystemExit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("fixture","verify"))
    parser.add_argument("folder", type=Path)
    parser.add_argument("--runtime", type=Path, required=True)
    args = parser.parse_args()
    args.folder.mkdir(parents=True, exist_ok=True)
    binary = str((args.runtime / "ffmpeg.exe").resolve())
    if args.action == "fixture":
        fixture(args.folder, binary)
    else:
        decode(args.folder, binary, str((args.runtime / "ffprobe.exe").resolve()))
