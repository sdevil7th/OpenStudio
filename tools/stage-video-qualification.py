"""Stage an unpublished local Windows Release input for isolated installer QA.

No user media, audio settings, credentials or AI models are added to the input.
Only the application bundle, packaging tools and repository file fingerprints
are staged. Publishing the application is not part of this helper.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import zipfile

ROOT=Path(__file__).resolve().parents[1]

def digest(path):
    result=hashlib.sha256()
    with path.open('rb') as stream:
        while block:=stream.read(1024*1024):result.update(block)
    return result.hexdigest()

def stage(bundle,output,source_archive):
    output=output.resolve();bundle=bundle.resolve(strict=True)
    if not output.is_relative_to(ROOT) or output.is_relative_to(bundle) or output.exists():raise ValueError('Choose a fresh output directory inside this checkout, outside the bundle.')
    version=(bundle/'OpenStudio.version').read_text().strip()
    subprocess.run(['python',str(ROOT/'tools/validate-release-notes.py'),'--version',version],check=True)
    subprocess.run(['python',str(ROOT/'tools/release_build_policy.py'),'--bundle',str(bundle),'--version',version],check=True)
    output.mkdir(parents=True)
    shutil.copytree(bundle,output/'bundle',ignore=shutil.ignore_patterns('*.pdb','*.ilk','*.dmp','*.log'))
    names=['package-windows-release.ps1','windows-signing.ps1','validate-support-tool.py','support_package.py',
           'release_build_policy.py','validate-runtime-bundle.ps1','validate-release-notes.py',
           'run-window-lifecycle-smoke.ps1','OwnedDesktopProcess.psm1','test-video-installed-release.ps1',
           'verify-video-qualification-input.py','run-linked-video-ui-review.ps1','linked-video-ui-review.mjs',
           'run-video-export-ui-review.ps1','video-export-ui-review.mjs']
    paths=['tools/'+name for name in names]+['LICENSE','packaging/windows/OpenStudio.iss',
           'thirdparty/ffmpeg/runtime-lock.json','docs/releases/'+version+'.md','frontend/package.json']
    for name in paths:
        target=output/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(ROOT/name,target)
    # These two owned fixtures are generated colour/tone patterns, not user video.
    for source,name in [('output/review/video-p02-quadrants.mkv','linked.mkv'),('output/review/video-p03-fixtures/offset.mkv','export.mkv')]:
        target=output/'fixtures'/name;target.parent.mkdir(exist_ok=True);shutil.copy2(ROOT/source,target)
    for name in ['playwright','playwright-core']:
        shutil.copytree(ROOT/'frontend/node_modules'/name,output/'frontend/node_modules'/name)
    lock=json.loads((ROOT/'thirdparty/ffmpeg/runtime-lock.json').read_text())
    if digest(source_archive)!=lock['assets']['correspondingSource']['sha256']:raise ValueError('Corresponding source does not match the published pin.')
    target=output/'dist/windows'/lock['assets']['correspondingSource']['name'];target.parent.mkdir(parents=True)
    shutil.copy2(source_archive,target)
    source_names=subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z'],cwd=ROOT).decode().split('\0')
    source=[{'path':name,'sha256':digest(ROOT/name)} for name in sorted(set(source_names)) if name and (ROOT/name).is_file()]
    (output/'source-fingerprints.json').write_text(json.dumps(source,indent=2)+'\n',encoding='utf-8')
    manifest={'purpose':'video_runtime_installed_qualification','applicationPublished':False,'applicationVersion':version,
              'sourceBase':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
              'sourceState':'uncommitted_working_tree','runtimeVersion':lock['runtimeVersion'],'files':[]}
    for file in sorted(p for p in output.rglob('*') if p.is_file()):
        manifest['files'].append({'path':file.relative_to(output).as_posix(),'size':file.stat().st_size,'sha256':digest(file)})
    (output/'qualification-input.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
    from importlib.util import spec_from_file_location,module_from_spec
    spec=spec_from_file_location('qualification_input',ROOT/'tools/verify-video-qualification-input.py');module=module_from_spec(spec);spec.loader.exec_module(module);module.verify(output)
    archive=output.parent/'video-runtime-windows-qualification.zip'
    if archive.exists():raise ValueError('Qualification archive already exists; choose a fresh parent.')
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as zipped:
        for file in sorted(p for p in output.rglob('*') if p.is_file()):zipped.write(file,file.relative_to(output).as_posix())
    print(json.dumps({'archive':str(archive),'size':archive.stat().st_size,'sha256':digest(archive),'applicationPublished':False}))

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--bundle',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);parser.add_argument('--corresponding-source',type=Path,required=True);args=parser.parse_args()
    stage(args.bundle,args.output,args.corresponding_source)
