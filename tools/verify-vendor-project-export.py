"""Compare packaged cold/repeat stems and the matching independently rendered vendor-only reference."""
import argparse
import json
from pathlib import Path
import numpy as np
import soundfile as sf


p=argparse.ArgumentParser()
p.add_argument("folder",type=Path)
p.add_argument("--reference",type=Path,required=True)
p.add_argument("--baseline",action="store_true")
args=p.parse_args()
root=args.folder


def audio(file):
    a,rate=sf.read(file,always_2d=True)
    assert rate==44100 and a.shape==(352800,2) and np.isfinite(a).all() and np.max(np.abs(a))>.01
    return a


def difference(a,b):
    spans=[(0,.05),(.5,1.5),(3,4),(6,7.5),(7.95,8)]
    return {"max":float(np.max(np.abs(b-a))),"rms":float(np.sqrt(np.mean((a-b)**2))),
        "windows":[{"start":s,"end":e,"gainDifferenceDB":float(10*np.log10(np.mean(y**2)/np.mean(x**2))),
                    "max":float(np.max(np.abs(x-y)))} for s,e in spans
                   for x,y in [(a[round(s*44100):round(e*44100)],b[round(s*44100):round(e*44100)])]]}


ref=audio(args.reference)
result={}
for route in ["isolated","project"]:
    a,b=[audio(root/(route+"-"+passname+".wav")) for passname in ["cold","repeat"]]
    report=json.loads((root/(route+"-cold_render_route_report.json")).read_text(encoding="utf-8-sig"))
    result[route]={"preparationCount":report.get("hostedSilentStartupCount",0),"coldRepeat":difference(a,b)}
    if route=="isolated":
        result[route]["independentCold"]=difference(ref,a)
        result[route]["independentRepeat"]=difference(ref,b)
    print(route,json.dumps(result[route]))
(root/"pcm-comparison.json").write_text(json.dumps(result,indent=2))
if not args.baseline:
    assert all(item["preparationCount"]==1 for item in result.values())
    assert all(abs(w["gainDifferenceDB"])<.01 for item in result.values() for w in item["coldRepeat"]["windows"])
    assert all(item["coldRepeat"]["rms"]<1e-4 for item in result.values())
