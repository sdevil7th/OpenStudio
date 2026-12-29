"""Check source-time rounding against independently numbered coarse-timebase fixtures."""
import argparse
import bisect
from fractions import Fraction
import json
from pathlib import Path
import subprocess


def run(command):
    return subprocess.check_output(list(map(str,command)),timeout=60)


def nearest_tick(value):
    return (value.numerator*2+value.denominator)//(2*value.denominator)


def check_case(folder,runtime,variable):
    kind="vfr" if variable else "cfr"
    movie=folder/(kind+".mkv")
    ffmpeg,probe=runtime/"ffmpeg.exe",runtime/"ffprobe.exe"
    if not movie.exists():
        # Delay every third source frame another four whole ticks in the VFR fixture.
        filters="settb=1/1000"+(",setpts='PTS+if(eq(mod(N,3),2),4,0)'" if variable else "")
        run([ffmpeg,"-nostdin","-v","error","-n","-f","lavfi","-i","nullsrc=s=16x16:r=30:d=2,geq=lum=32+N:cb=128:cr=128",
             "-vf",filters,"-fps_mode","passthrough","-enc_time_base","1/1000","-c:v","ffv1",movie])
    data=json.loads(run([probe,"-v","error","-select_streams","v:0","-show_entries",
                        "stream=codec_name,start_pts,avg_frame_rate,r_frame_rate,time_base:packet=pts",
                        "-of","json",movie]))
    stream=data["streams"][0]
    ticks=sorted(int(row["pts"]) for row in data["packets"])
    base=Fraction(stream["time_base"])
    assert base==Fraction(1,1000)
    assert ticks==[nearest_tick(Fraction(i,30)/base)+(4 if variable and i%3==2 else 0) for i in range(60)]
    authored=[Fraction(i,30) if ticks[i]==nearest_tick(Fraction(i,30)/base) else ticks[i]*base for i in range(len(ticks))]
    runs=[]
    for offset in (Fraction(0),Fraction(2,30),Fraction("0.0665"),Fraction("0.0668"),Fraction("0.0708"),Fraction("0.0712"),Fraction("0.104"),Fraction("0.107")):
        requests=[offset+Fraction(i,30) for i in range(12)]
        strict=[bisect.bisect_right(ticks,t/base)-1 for t in requests]
        expected=[bisect.bisect_right(authored,t)-1 for t in requests]
        origin=nearest_tick(offset*10**9)+2
        old=f"settb=1/1000000000,setpts=PTS-{origin},fps=fps=30:start_time=0:round=up"
        regular="settb=1/1000000000,setpts='st(0,round(PTS*30/1000000000)*1000000000/30);if(eq(round(ld(0)/1000000)*1000000,PTS),round(ld(0)),PTS)',"
        def pictures(filters):
            raw=run([ffmpeg,"-v","error","-copyts","-i",movie,"-vf",filters,"-frames:v","12",
                     "-pix_fmt","yuv420p","-f","rawvideo","-"])
            assert len(raw)==12*384
            return [raw[i*384]-32 for i in range(12)]
        actual,candidate=pictures(old),pictures(regular+old)
        assert actual==strict,(kind,offset,actual,strict)
        assert candidate==expected,(kind,offset,candidate,expected)
        runs.append(dict(offset=str(offset),requested=[str(t) for t in requests],strictBefore=strict,
                         authoredPresentation=expected,previousFilter=actual,cadenceRoundTrip=candidate))
    return dict(kind=kind,stream=stream,packetPTS=ticks,runs=runs)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("folder",type=Path)
    parser.add_argument("--runtime",type=Path,required=True)
    args=parser.parse_args()
    args.folder.mkdir(parents=True,exist_ok=True)
    report=[check_case(args.folder,args.runtime.resolve(),variable) for variable in (False,True)]
    (args.folder/"clock.json").write_text(json.dumps(report,indent=2))
    for case in report:
        first=case["runs"][0]
        print(case["kind"],case["stream"],case["packetPTS"][:9],"old",first["previousFilter"],"round-trip",first["cadenceRoundTrip"])
