"""Check bounded prototype file/signal invariants; sound quality is not asserted."""
import argparse
from array import array
import json
import math
from pathlib import Path
import struct
import subprocess
import sys


def decode(ffmpeg, file):
    header = file.read_bytes()
    if header[:4] != b'RIFF' or header[8:12] != b'WAVE':
        raise ValueError(f'Not a RIFF WAVE: {file}')
    at, fmt, data_size = 12, None, None
    while at + 8 <= len(header):
        tag, size = struct.unpack_from('<4sI', header, at)
        if tag == b'fmt ':
            fmt = struct.unpack_from('<HHIIHH', header, at + 8)
        if tag == b'data':
            data_size = size
        at += 8 + size + (size & 1)
    if fmt is None or data_size is None:
        raise ValueError(f'Incomplete WAVE: {file}')
    _, channels, rate, _, alignment, bits = fmt
    raw = subprocess.run([ffmpeg, '-v', 'error', '-i', str(file), '-f', 'f32le',
                          '-acodec', 'pcm_f32le', 'pipe:1'], check=True, capture_output=True).stdout
    values = array('f')
    values.frombytes(raw)
    if sys.byteorder != 'little':
        values.byteswap()
    return values, {'channels': channels, 'sampleRate': rate, 'bits': bits,
                    'frames': data_size // alignment, 'decodedFrames': len(values) // channels}


def frequency_bands(values):
    # A small diagnostic only. Synthetic sustained input is not a vocal audition.
    samples = [(values[i] + values[i + 1]) * .5 for i in range(48000, 144000, 2)]
    result = {}
    for frequency in [220, 440, 880]:
        coefficient = 2 * math.cos(2 * math.pi * frequency / 48000)
        a = b = 0.
        for sample in samples:
            value = sample + coefficient * a - b
            b, a = a, value
        result[str(frequency)] = max(0., a*a + b*b - coefficient*a*b) / len(samples)**2
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--native', required=True)
    parser.add_argument('--ui', required=True)
    parser.add_argument('--ffmpeg', required=True)
    args = parser.parse_args()
    native_path, ui_path = Path(args.native), Path(args.ui)
    native = json.loads(native_path.read_text(encoding='utf-8-sig'))
    ui = json.loads(ui_path.read_text(encoding='utf-8-sig'))
    files = [(f"kind-{entry['kind']}-bpm-{int(entry['tempo'])}", Path(entry['path']), 144000, entry['kind'] == 2)
             for entry in native['stretchPrototype']['artifacts']]
    files += [('captured-tempo-map', native_path.parent / 'stretch-prototype/captured-tempo-map.wav', 132000, False)]
    files += [(key, Path(ui[key]), 131072, False) for key in ['liveFile', 'renderedFile', 'recalledFile']]
    decoded, reports = {}, {}
    for name, file, frames, sustained in files:
        values, info = decode(args.ffmpeg, file)
        decoded[name] = values
        finite = all(math.isfinite(value) for value in values)
        rms = math.sqrt(sum(value*value for value in values) / max(1, len(values)))
        passed = finite and info['channels'] == 2 and info['sampleRate'] == 48000 and info['frames'] == frames and info['decodedFrames'] == frames and rms > 1e-6
        reports[name] = {**info, 'path': str(file), 'finite': finite, 'peak': max(map(abs, values), default=0), 'rms': rms, 'pass': passed}
        if name.startswith('kind-'):
            reports[name]['preparation_lead_silent'] = all(value == 0 for value in values[:24000])
            reports[name]['pass'] &= reports[name]['preparation_lead_silent']
        if sustained:
            reports[name]['frequency_bands_diagnostic_only'] = frequency_bands(values)
    comparisons = {}
    for key in ['renderedFile', 'recalledFile']:
        a, b = decoded['liveFile'], decoded[key]
        comparisons[key] = {'samples': min(len(a), len(b)), 'maximum': max((abs(x-y) for x, y in zip(a,b)), default=0)}
    report = {'pass': all(item['pass'] for item in reports.values()), 'files': reports,
              'pcm_difference_diagnostic_only': comparisons, 'subjective_quality': 'not_asserted',
              'real_vocal_quality': 'not_asserted', 'hardware': 'not_asserted', 'deadlineQualification': 'pending'}
    (ui_path.parent / 'audio-analysis.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({'pass': report['pass'], 'audioFiles': len(reports), 'subjective_quality': 'not_asserted'}))
    return 0 if report['pass'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
