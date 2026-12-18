"""Author a synthetic HDR10 reference with a local test encoder, or inspect a packaged copy."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import numpy as np
from PIL import Image


p=argparse.ArgumentParser()
p.add_argument("mode",choices=["fixtures","verify"])
p.add_argument("folder",type=Path)
p.add_argument("--source",type=Path)
p.add_argument("--runtime",type=Path,default=Path("build/OpenStudio_artefacts/Debug"))
args=p.parse_args()
folder=args.folder.resolve()
folder.mkdir(parents=True,exist_ok=True)
app=str((args.runtime/"ffmpeg.exe").resolve())
probe=str((args.runtime/"ffprobe.exe").resolve())


def fixtures():
    w,h=288,144
    luminance=np.array([.005,.1,1,10,50,100,203,500,1000])/10000
    m1,m2,c1,c2,c3=2610/16384,2523/32,3424/4096,2413/128,2392/128
    code=np.round(64+876*((c1+c2*luminance**m1)/(1+c3*luminance**m1))**m2).astype("<u2")
    y=np.repeat(np.tile(code,(h,1)),32,axis=1)
    u=np.full((h//2,w//2),512,dtype="<u2")
    v=u.copy()
    u[:18]=650
    v[:18]=350
    data=(y.tobytes()+u.tobytes()+v.tobytes())*24
    # The optional system x265 build is solely a fixture author. The desktop
    # app uses its pinned decoder, muxer and FFprobe for the entire workflow.
    encoder=shutil.which("ffmpeg")
    for name,master in [("hdr10",True),("no-mastering",False)]:
        params="pools=1:frame-threads=1:log-level=error:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc"
        if master:
            params+=":hdr10=1:master-display=G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L(10000000,50):max-cll=1000,400"
        subprocess.run([encoder,"-v","error","-nostdin","-n","-f","rawvideo","-pixel_format","yuv420p10le",
                        "-video_size",f"{w}x{h}","-framerate","24","-i","pipe:0","-c:v","libx265",
                        "-x265-params",params,"-tag:v","hvc1","-color_range","tv","-colorspace","bt2020nc",
                        "-color_primaries","bt2020","-color_trc","smpte2084","-movflags","+write_colr",str(folder/(name+"-vui.mp4"))],input=data,check=True)
        subprocess.run([app,"-v","error","-nostdin","-n","-i",str(folder/(name+"-vui.mp4")),"-map","0:v:0","-c:v","copy",
                        "-movflags","+write_colr",str(folder/(name+".mp4"))],check=True)
    source=(folder/"hdr10.mp4").read_bytes()
    colr=b"colrnclx\x00\x09\x00\x10\x00\x09"
    assert source.count(colr)==1
    (folder/"bad-container.mp4").write_bytes(source.replace(colr,b"colrnclx\x00\x01\x00\x10\x00\x09"))


def inspect(file):
    info=json.loads(subprocess.check_output([probe,"-v","error","-select_streams","v:0","-read_intervals","%+#32","-show_frames","-show_streams","-of","json",str(file)]))
    stream=info["streams"][0]
    tags={k:stream[k] for k in ["codec_name","profile","pix_fmt","color_range","color_space","color_primaries","color_transfer"]}
    assert list(tags.values())==["hevc","Main 10","yuv420p10le","tv","bt2020nc","bt2020","smpte2084"]
    side=[x for x in info["frames"][0]["side_data_list"] if x["side_data_type"] in ("Mastering display metadata","Content light level metadata")]
    assert len(side)==2
    assert file.read_bytes().count(b"colrnclx\x00\x09\x00\x10\x00\x09\x00")==1
    packets=json.loads(subprocess.check_output([probe,"-v","error","-select_streams","v:0","-show_packets","-show_data_hash","sha256","-show_entries","packet=pts_time,dts_time,duration_time,data_hash","-of","json",str(file)]))["packets"]
    return {"color":tags,"mastering":side,"packets":packets}


def verify():
    original=inspect(args.source.resolve())
    delivered=inspect(folder/"hdr10-copy"/"video.mp4")
    assert len(original["packets"])==24 and original==delivered
    report=json.loads((folder/"hdr10-copy"/"delivery.json").read_text(encoding="utf-8-sig"))
    assert report["verifiedHdr10OriginalPicture"] and report["videoEncoder"]=="copy"
    image=np.asarray(Image.open(folder/"timing-reference.jpg").convert("RGB")).astype(int)
    pixels=image[72,16::32]
    assert np.max(np.ptp(pixels,axis=1))<6 and np.min(np.diff(pixels[2:,0]))>=6
    assert np.max(np.ptp(image[8:24,16:-16],axis=2))>35
    output={"sourcePacketCount":len(original["packets"]),"identicalPacketTimingAndHashes":True,
            "masteringAndCLL":original["mastering"],"containerColor":"nclx 9/16/9 limited","referenceGrayCodes":pixels[:,0].tolist(),
            "previewMode":"tone-mapped SDR","physicalHdrMonitoring":"not_asserted"}
    (folder/"hdr10-verification.json").write_text(json.dumps(output,indent=2))
    print(json.dumps(output))


fixtures() if args.mode=="fixtures" else verify()
