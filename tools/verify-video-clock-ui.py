"""Read the retained WebView images against an ordinal decode of the original fixtures."""
import argparse
from bisect import bisect_right
from collections import Counter
from fractions import Fraction
from hashlib import sha256
import io
import json
from pathlib import Path
import subprocess

from PIL import Image


def decode(command):
    return subprocess.check_output(list(map(str,command)),timeout=30)


def reference(file, runtime, kind):
    stream=json.loads(decode([runtime/'ffprobe.exe','-v','error','-select_streams','v:0','-show_entries',
                              'stream=time_base:packet=pts','-of','json',file]))
    assert stream['streams'][0]['time_base']=='1/1000'
    packets=[int(p['pts']) for p in stream['packets']]
    # The source fixture imprints ID n directly as plane Y = 32+n.
    cmd=[runtime/'ffmpeg.exe','-nostdin','-v','error','-i',file,'-map','0:v:0','-fps_mode','passthrough']
    yuv=decode([*cmd,'-pix_fmt','yuv420p','-f','rawvideo','-'])
    assert len(packets)==60 and len(yuv)==60*384
    assert all(yuv[i*384:i*384+256]==bytes([32+i])*256 for i in range(60))
    # Independent display conversions. Neither command seeks, changes cadence
    # or passes a time to a filter. Each frame therefore retains its input ID.
    rgb=decode([*cmd,'-pix_fmt','bgr24','-f','rawvideo','-'])
    jpg=decode([*cmd,'-vf','scale=160:90:force_original_aspect_ratio=decrease','-c:v','mjpeg','-f','image2pipe','-'])
    thumb=[Image.open(io.BytesIO(part+b'\xff\xd9')).convert('RGB').getpixel((3,3))[0]
           for part in jpg.split(b'\xff\xd9') if part]
    monitor=list(rgb[::16*16*3])
    assert len(monitor)==len(thumb)==len(set(monitor))==len(set(thumb))==60
    pts=[]
    for ordinal,stored in enumerate(packets):
        nominal=Fraction(ordinal,30)
        delay=4 if kind=='vfr' and ordinal%3==2 else 0
        assert stored==round(nominal*1000)+delay
        pts.append(stored*1_000_000 if delay else round(nominal*1_000_000_000))
    return pts, {value:i for i,value in enumerate(thumb)}, {value:i for i,value in enumerate(monitor)}


def verify(folder,runtime):
    result=json.loads((folder/'samples.json').read_text(encoding='utf8'))
    assert not result['errors'],result['errors']
    report=[]
    for kind,identity in result['sources'].items():
        file=Path(identity['source'])
        assert sha256(file.read_bytes()).hexdigest()==identity['sha256']
        pts,thumb,monitor=reference(file,runtime,kind)
        for row in (r for r in result['rows'] if r['kind']==kind):
            role=row['role']
            image=Image.open(folder/'frames'/(row['hash']+'.jpg')).convert('RGB')
            image_id=(thumb if role in ('single','batch','split-head','split-tail') else monitor)[image.getpixel((3,3))[0]]
            if role in ('stopped','neighbor-stop'):
                t=row['clock']-identity['start']
            elif role=='moving':
                t=row['grid']
            else:
                t=row['time']
            ns=round(t*1e9)
            expected=bisect_right(pts,ns)-1
            stamp_ok=(role!='split-head' or ns==71_000_000) and (role!='split-tail' or ns==70_999_999)
            report.append(dict(kind=kind,role=role,requestNs=ns,expected=expected,actual=image_id,pass_=image_id==expected and stamp_ok))
    failures=[r for r in report if not r['pass_']]
    summary=dict(appSha256=result['appSha256'],samples=len(report),passes=len(report)-len(failures),
                 counts=dict(Counter(r['role'] for r in report)),failures=failures,observations=report)
    (folder/'verified-pixels.json').write_text(json.dumps(summary,indent=2),encoding='utf8')
    print(f"{summary['passes']}/{len(report)} image identities: {summary['counts']}.")
    for row in failures:
        print(row)
    return not failures


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('folder',type=Path)
    parser.add_argument('--runtime',type=Path,required=True)
    args=parser.parse_args()
    raise SystemExit(0 if verify(args.folder,args.runtime) else 1)
