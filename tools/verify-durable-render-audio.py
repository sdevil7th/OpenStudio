"""Independent container/file checks; PCM comparisons remain diagnostic_only."""
import argparse,array,importlib.util,json,math,subprocess,sys
from pathlib import Path

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);parser.add_argument('--ffmpeg',required=True);args=parser.parse_args()
    root=Path(args.output);initial=json.loads((root/'initial.json').read_text(encoding='utf-8'));recall=json.loads((root/'recall.json').read_text(encoding='utf-8'))
    a=initial['artifacts'];b=recall['artifacts'];paths={key:a[key] for key in ['aReference','aQueued','aSecondary','bReference','bAfter']};paths.update({key:b[key] for key in ['restarted','restartedSecondary']})
    samples={};signals={}
    for name,file in paths.items():
        raw=subprocess.run([args.ffmpeg,'-v','error','-i',file,'-f','f32le','-acodec','pcm_f32le','-ac','2','-ar','48000','pipe:1'],check=True,capture_output=True).stdout
        pcm=array.array('f');pcm.frombytes(raw)
        if sys.byteorder!='little':pcm.byteswap()
        finite=all(math.isfinite(x) for x in pcm);peak=max(map(abs,pcm),default=0);samples[name]=pcm
        signals[name]={'frames':len(pcm)//2,'finite':finite,'peak':peak,'pass':len(pcm)==96000 and finite and peak>1e-6}
    def compare(left,right):
        x,y=samples[left],samples[right];return {'samples':min(len(x),len(y)),'maximum':max((abs(a-b) for a,b in zip(x,y)),default=0),'diagnostic_only':True}
    module=Path(__file__).with_name('verify-render-metadata.py');spec=importlib.util.spec_from_file_location('metadata_reader',module);metadata=importlib.util.module_from_spec(spec);spec.loader.exec_module(metadata)
    wav=metadata.riff_tags(Path(a['aQueued']).read_bytes());ogg=metadata.vorbis_tags(Path(b['restartedSecondary']).read_bytes())
    expected={'title':'Queued \u09ac\u09be\u0982\u09b2\u09be \U0001f3b8','artist':'Queue Artist','year':'2026','isrc':'GBAAA2612345'}
    tagsPass=all(wav.get(k)==v for k,v in expected.items()) and ogg.get('title')=='Restart \u09ac\u09be\u0982\u09b2\u09be \U0001f3b8' and 'isrc' not in ogg
    report={'pass':all(v['pass'] for v in signals.values()) and tagsPass,'signals':signals,'metadata':{'pass':tagsPass,'wav':wav,'ogg':ogg},
      'pcm_diagnostic_only':{'captured_A':compare('aReference','aQueued'),'shared_master_flac':compare('aQueued','aSecondary'),'restored_B':compare('bReference','bAfter'),'restarted_B':compare('bReference','restarted')},
      'subjective_quality':'not_asserted','hardware':'not_asserted','deadlineQualification':'pending'}
    (root/'audio-analysis.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'pass':report['pass'],'files':len(paths),'metadata':tagsPass,'pcm_comparisons':'diagnostic_only'}));return 0 if report['pass'] else 1
if __name__=='__main__':raise SystemExit(main())
