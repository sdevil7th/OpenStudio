"""Check file/signal invariants; PCM comparisons are diagnostic, never listening QA."""
import argparse
import array
import json
import math
from pathlib import Path
import subprocess
import sys


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);parser.add_argument('--ffmpeg',required=True);args=parser.parse_args()
    root=Path(args.output);initial=json.loads((root/'initial.json').read_text(encoding='utf-8-sig'));recall=json.loads((root/'recall.json').read_text(encoding='utf-8-sig'))
    paths={key:initial['artifacts'][key] for key in ['before','after','second','paused']};paths['recalled']=recall['artifacts']['recalled']
    decoded={};signals={}
    for name,path in paths.items():
        raw=subprocess.run([args.ffmpeg,'-v','error','-i',path,'-f','f32le','-acodec','pcm_f32le','-ac','2','-ar','48000','pipe:1'],check=True,capture_output=True).stdout
        values=array.array('f');values.frombytes(raw)
        if sys.byteorder!='little':values.byteswap()
        decoded[name]=values;finite=all(math.isfinite(value) for value in values);peak=max(map(abs,values),default=0);rms=math.sqrt(sum(value*value for value in values)/max(1,len(values)))
        passed=finite and len(values)==(4096 if name=='paused' else 96000) and (peak==0 if name=='paused' else rms>1e-6)
        signals[name]={'frames':len(values)//2,'finite':finite,'peak':peak,'rms':rms,'pass':passed}
    def compare(a,b):
        size=min(len(decoded[a]),len(decoded[b]));return {'samples':size,'maximum':max((abs(decoded[a][i]-decoded[b][i]) for i in range(size)),default=0)}
    distinct=compare('before','second')['maximum']>1e-5
    report={'pass':all(value['pass'] for value in signals.values()) and distinct,'signals':signals,'different_projects_produce_different_pcm':distinct,
        'pcm_diagnostic_only':{'returning_project_a':compare('before','after'),'recalled_project_b':compare('second','recalled')},'subjective_quality':'not_asserted','hardware':'not_asserted','deadlineQualification':'pending'}
    (root/'audio-analysis.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'pass':report['pass'],'files':len(signals),'pcm_comparisons':'diagnostic_only','subjective_quality':'not_asserted'}));return 0 if report['pass'] else 1


if __name__=='__main__':raise SystemExit(main())
