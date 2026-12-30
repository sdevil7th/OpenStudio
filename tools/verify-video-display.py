"""Create local SDR geometry fixtures or independently check their packaged deliveries."""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


parser = argparse.ArgumentParser()
parser.add_argument("action", choices=["fixtures", "verify", "verify-long-edit"])
parser.add_argument("directory", type=Path)
parser.add_argument("--runtime", type=Path, default=Path("build/OpenStudio_artefacts/Debug"))
args = parser.parse_args()
folder = args.directory.resolve()
folder.mkdir(parents=True, exist_ok=True)
ffmpeg = str((args.runtime / "ffmpeg.exe").resolve())
ffprobe = str((args.runtime / "ffprobe.exe").resolve())


def ff(*options, data=None):
    return subprocess.run([ffmpeg, "-v", "error", "-nostdin", *map(str,options)],
                          input=data, stdout=subprocess.PIPE, check=True).stdout


def probe(file):
    return json.loads(subprocess.check_output([ffprobe, "-v", "error", "-show_streams",
                                               "-of", "json", str(file)]))["streams"][0]


colors = np.array([[218,35,33], [29,195,50], [30,45,220], [225,193,20]])


def image_for(index):
    image = Image.new("RGB", (192,108))
    draw = ImageDraw.Draw(image)
    for i, color in enumerate(colors):
        x, y = (i%2)*96, (i//2)*54
        draw.rectangle((x,y,x+95,y+53), fill=tuple(color))
        draw.text((x+2,y+2), f"{i+1}:{index:02d}", fill="white")
    # Both moving edges and individual frame labels reveal a reversed or combed field.
    x = 24+(index%12)*10
    draw.rectangle((x,44,x+9,65), fill="white")
    return image.tobytes()


def generate():
    raw = b"".join(image_for(i) for i in range(24))
    src = ["-f","rawvideo","-pixel_format","rgb24","-video_size","192x108","-framerate","24","-i","pipe:0"]
    ff("-n",*src,"-vf","setsar=4/3","-c:v","mpeg4","-q:v","2",folder/"anamorphic.mp4",data=raw)
    for name, angle in [("portrait",90),("clockwise",270),("inverted",180),("diagonal",45)]:
        ff("-n","-display_rotation",angle,"-i",folder/"anamorphic.mp4","-c","copy",folder/(name+".mp4"))
    progressive=np.frombuffer(raw,dtype=np.uint8).reshape(24,108,192,3)
    for name, parity, field in [("top",0,"tt"),("bottom",1,"bb")]:
        woven=progressive[::2].copy()
        woven[:,1-parity::2]=progressive[1::2,1-parity::2]
        interlaced=list(src)
        interlaced[interlaced.index("24")]="12"
        ff("-n",*interlaced,"-vf","format=yuv444p,setfield="+("tff" if parity==0 else "bff"),"-c:v","ffv1",
           folder/(name+".mkv"),data=woven.tobytes())
    ff("-n","-i",folder/"anamorphic.mp4","-vf","setparams=color_trc=smpte2084","-color_trc","smpte2084",
       "-color_primaries","bt2020","-colorspace","bt2020nc","-c:v","ffv1",folder/"pq.mkv")
    ff("-n","-i",folder/"anamorphic.mp4","-vf","scale=3840:2160,setsar=1","-frames:v","6","-threads","2","-c:v","mpeg4","-q:v","2",folder/"uhd.mp4")
    ff("-n","-f","lavfi","-i","color=blue:s=96x64:r=1:d=1802","-f","lavfi","-i","sine=frequency=240:sample_rate=48000",
       "-t","1802","-vf","drawbox=x=0:y=0:w=iw/2:h=ih:color=red:t=fill","-c:v","mpeg4","-q:v","2","-c:a","aac","-b:a","48k",folder/"long.mp4")
    for file in folder.iterdir():
        if file.suffix in (".mkv",".mp4"):
            info=probe(file)
            print(file.name,info.get("field_order"),info.get("color_transfer"),info.get("sample_aspect_ratio"),info.get("side_data_list",[{}])[0].get("rotation"))


def decode(file, frame=0):
    size=probe(file)
    rgb = ff("-noautorotate","-i",file,"-vf",f"select=eq(n\\,{frame})","-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","pipe:1")
    return np.frombuffer(rgb,dtype=np.uint8).reshape(size["height"],size["width"],3)


def corners(pixels,expected,side_bars=False):
    h,w = pixels.shape[:2]
    left,right=(.32,.67) if side_bars else (.2,.8)
    for (x,y), color in zip([(left,.25),(right,.25),(left,.78),(right,.78)],expected):
        color_sample = pixels[int(y*h),int(x*w)].astype(float)
        assert np.max(abs(color_sample-colors[color]))<35, (x,y,color,color_sample)
    if side_bars:
        assert np.max(pixels[int(.25*h),int(.06*w)]) < 22


def verify():
    observed={}
    for role in ["head","tail","monitor"]:
        pixels=np.asarray(Image.open(folder/f"portrait-{role}.jpg").convert("RGB"))
        assert abs(pixels.shape[1]/pixels.shape[0]-108/256)<.015
        corners(pixels,[1,3,0,2])
        observed[role]=list(pixels.shape)
    assert (folder/"portrait-head.jpg").read_bytes() != (folder/"portrait-tail.jpg").read_bytes()
    for name,expected in [("clockwise",[2,0,3,1]),("inverted",[3,2,1,0])]:
        corners(np.asarray(Image.open(folder/(name+"-monitor.jpg")).convert("RGB")),expected)
    cropped = decode(folder/"upright-edited"/"video.mkv",6)
    assert cropped.shape[:2] == (256,108)
    corners(cropped,[1,1,0,0],True)
    copied=folder/"upright-copy"/"video.mp4"
    copy=probe(copied)
    assert copy["sample_aspect_ratio"]=="4:3" and copy["side_data_list"][0]["rotation"]==90
    for field in ("top", "bottom"):
        output=folder/(field+"-edited")/"video.mkv"
        p=probe(output)
        assert p.get("field_order","unknown") in ["progressive","unknown"]
        assert p["avg_frame_rate"]=="12/1"
        for n in range(12):
            pic=decode(output,n)
            # The authored 12 fps sequence rounds its container timestamps
            # to milliseconds. Read each output at the original frame index.
            expected_x = 24 + ((2 * n) % 12) * 10
            # Inspect both line parities separately. Weaving would move the bar by 10 px between rows.
            for row in [50,51]:
                white=np.flatnonzero(np.min(pic[row,10:180,:],axis=1)>197)+10
                assert len(white)>=4 and abs(np.mean(white)-expected_x-4.5)<3, (field,n,row,white)
        observed[field] = {"width":p["width"],"height":p["height"],"rate":p["avg_frame_rate"]}
    uhd=folder/"uhd-short"/"video.mp4"
    info=probe(uhd)
    assert (info["width"],info["height"],info["codec_name"])==(3840,2160,"h264")
    corners(decode(uhd,1),[0,1,2,3])
    observed["uhd"]={"bytes":uhd.stat().st_size,"profile":info["profile"]}
    long=folder/"long-copy"/"video.mp4"
    info=probe(long)
    assert info["codec_name"]=="mpeg4" and int(info["nb_frames"])==1802 and float(info["duration"])==1802.0
    original=Path(json.loads((folder/"long-case.json").read_text())["source"])
    assert ff("-i",original,"-map","0:v:0","-c:v","copy","-f","hash","pipe:1")==ff("-i",long,"-map","0:v:0","-c:v","copy","-f","hash","pipe:1")
    at_tail=ff("-ss","1800","-i",long,"-t","1","-map","0:a:0","-f","f32le","pipe:1")
    samples=np.frombuffer(at_tail,dtype="<f4")
    assert samples.size>=95000 and .015 < np.sqrt(np.mean(samples**2)) < .2
    observed["long"]={"frames":1802,"seconds":1802,"tailRms":float(np.sqrt(np.mean(samples**2)))}
    (folder/"independent-pixels.json").write_text(json.dumps(observed,indent=2))
    print(json.dumps(observed))


def verify_long_edit():
    import soundfile as sf

    case = json.loads((folder / "long-edit.json").read_text(encoding="utf8"))
    delivery = folder / "thirty-minute-edit"
    movie = delivery / "video.mp4"
    streams = json.loads(subprocess.check_output([
        ffprobe, "-v", "error", "-show_streams", "-of", "json", str(movie)
    ]))["streams"]
    picture = next(s for s in streams if s["codec_type"] == "video")
    sound = next(s for s in streams if s["codec_type"] == "audio")
    assert (picture["codec_name"], picture["width"], picture["height"], picture["avg_frame_rate"]) == ("h264", 640, 360, "24/1")
    assert int(picture["nb_frames"]) == 43200 and float(picture["duration"]) == 1800
    assert sound["codec_name"] == "aac" and sound["channels"] == 2 and int(sound["sample_rate"]) == 48000

    # Decode every picture. The red (left) half of the source fills the
    # centre of the output; black surrounds the crop and both one-second gaps.
    raw = ff("-i", movie, "-an", "-vf", "scale=16:4:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1")
    pictures = np.frombuffer(raw, dtype=np.uint8).reshape(43200, 4, 16, 3)
    assert np.max(pictures[:24]) < 12 and np.max(pictures[-24:]) < 12
    active = pictures[24:-24]
    assert np.min(active[:, :, 7:9, 0]) > 225 and np.max(active[:, :, 7:9, 1:]) < 30
    assert np.max(active[:, :, [0, 15]]) < 15

    # Read the full lossless master in chunks, including both channels and
    # the exact cut samples. Avoid retaining a half-hour of PCM in memory.
    rate = 48000
    max_error = 0.0
    with sf.SoundFile(delivery / "mix.wav") as mix, sf.SoundFile(case["prepared"]) as source:
        assert len(mix) == rate * 1800 and (mix.samplerate, mix.channels) == (rate, 2)
        assert (source.samplerate, source.channels) == (rate, 1)
        assert not np.any(mix.read(rate, dtype="float32"))
        source.seek(3 * rate)
        for _ in range(1798):
            block = mix.read(rate, dtype="float32")
            expected = source.read(rate, dtype="float32", always_2d=True)
            assert block.shape == (rate, 2) and expected.shape == (rate, 1)
            max_error = max(max_error, float(np.max(np.abs(block - expected))))
        assert not np.any(mix.read(rate, dtype="float32"))
        assert max_error < 1e-6, max_error
        correlations = []
        for start in [1.25, 900.5, 1798.5]:
            mix.seek(round(start * rate))
            expected = mix.read(rate // 4, dtype="float32")[:, 0]
            data = ff("-ss", start, "-i", movie, "-t", "0.25", "-map", "0:a:0", "-c:a", "pcm_f32le", "-f", "f32le", "pipe:1")
            heard = np.frombuffer(data, dtype="<f4").reshape(-1, 2)[:, 0]
            assert len(heard) == len(expected)
            coefficient = float(np.corrcoef(expected, heard)[0, 1])
            assert coefficient > .998, (start, coefficient)
            correlations.append(coefficient)
    evidence = dict(pictureFrames=len(pictures), silentFramesAtEachEnd=rate, blackPicturesAtEachEnd=24,
                    losslessStereoFrames=1800 * rate, maximumMixError=max_error, aacWindowCorrelations=correlations)
    (folder / "decoded-long-edit.json").write_text(json.dumps(evidence, indent=2))
    print(json.dumps(evidence))


if args.action == "fixtures":
    generate()
elif args.action == "verify-long-edit":
    verify_long_edit()
else:
    verify()
