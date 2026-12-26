"""Verify a privately staged, local Release qualification input before execution."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import sys

def verify(root):
    root=Path(root).resolve(strict=True)
    manifest=json.loads((root/'qualification-input.json').read_text(encoding='utf-8'))
    if manifest.get('purpose')!='video_runtime_installed_qualification' or manifest.get('applicationPublished') is not False:
        raise ValueError('Input must identify an unpublished local qualification build.')
    files=manifest['files']
    if len({f['path'] for f in files})!=len(files):raise ValueError('Duplicate input paths.')
    for item in files:
        path=PurePosixPath(item['path'])
        if path.is_absolute() or '..' in path.parts or ':' in str(path) or '\\' in str(path):raise ValueError('Unsafe input path.')
        file=root/path
        if not file.resolve().is_relative_to(root) or file.is_symlink() or not file.is_file():raise ValueError('Missing or unsafe input file.')
        h=hashlib.sha256()
        with file.open('rb') as stream:
            while block:=stream.read(1024*1024):h.update(block)
        if file.stat().st_size!=item['size'] or h.hexdigest()!=item['sha256']:raise ValueError('Input file changed: '+str(path))
    actual={p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p!=root/'qualification-input.json'}
    if actual!={item['path'] for item in files}:raise ValueError('Unexpected input files.')
    print('Verified qualification input files:',len(files))

if __name__=='__main__':verify(sys.argv[1])
