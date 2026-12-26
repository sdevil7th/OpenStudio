"""Independent file/placement checks. Listening and hardware are not asserted."""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path

spec=importlib.util.spec_from_file_location("speech_audio",Path(__file__).with_name("verify-speech-audio.py"))
decoder=importlib.util.module_from_spec(spec)
spec.loader.exec_module(decoder)
parser=argparse.ArgumentParser()
parser.add_argument("--ui",type=Path,required=True)
parser.add_argument("--ffmpeg",required=True)
args=parser.parse_args()
result=json.loads((args.ui/"result.json").read_text(encoding="utf-8"))
checks={}
for name,path,rate,channels,frames in [("source",result["source"],16000,1,16000),("export",result["exported"],48000,2,288000)]:
    values,info=decoder.decode(args.ffmpeg,Path(path))
    finite=all(math.isfinite(v) for v in values)
    nonzero=max(map(abs,values),default=0)>1e-6
    passed=finite and nonzero and info["rate"]==rate and info["channels"]==channels and info["frames"]==frames==info["decodedFrames"]
    checks[name]={**info,"finite":finite,"nonzero":nonzero,"sha256":hashlib.sha256(Path(path).read_bytes()).hexdigest(),"pass":passed}
    if name=="export":
        before=max(map(abs,values[:int(4.9*rate)*channels]),default=0)
        placed=max(map(abs,values[int(5.1*rate)*channels:int(5.9*rate)*channels]),default=0)
        checks["native-placement-window"]={"silenceBeforeFiveSeconds":before<=1e-8,"signalWithinPlacedClip":placed>.001,"pass":before<=1e-8 and placed>.001}
report={"pass":all(c["pass"] for c in checks.values()),"checks":checks,"subjectiveQuality":"not_asserted","hardware":"not_asserted","deadlineQualification":"pending"}
(args.ui/"audio-analysis.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
print(json.dumps({"pass":report["pass"],"checks":len(checks)}))
raise SystemExit(0 if report["pass"] else 1)
