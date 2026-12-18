"""Bounded signal/routing verification; frequency/PCM differences are diagnostic only."""
import argparse
from array import array
import json
import math
from pathlib import Path
import subprocess
import sys


def read_audio(ffmpeg, path):
    data = subprocess.check_output([str(ffmpeg), '-v', 'error', '-i', str(path), '-ac', '2', '-ar', '48000', '-f', 'f32le', 'pipe:1'])
    samples = array('f'); samples.frombytes(data)
    if sys.byteorder != 'little': samples.byteswap()
    return samples


def band(samples, frequency):
    mono = [(samples[i] + samples[i+1]) / 2 for i in range(5760, min(len(samples)-1, 19200), 2)]
    coefficient = 2 * math.cos(2 * math.pi * frequency / 48000)
    a = b = 0.0
    for sample in mono:
        value = sample + coefficient * a - b; b = a; a = value
    return max(0.0, a*a + b*b - coefficient*a*b) / max(1, len(mono))**2


def main():
    parser = argparse.ArgumentParser(); parser.add_argument('--result', required=True); parser.add_argument('--ffmpeg', required=True)
    args = parser.parse_args(); result_path = Path(args.result); result = json.loads(result_path.read_text(encoding='utf-8-sig'))
    reports = {}; decoded = []
    for key in ['liveFile', 'renderedFile']:
        samples = read_audio(Path(args.ffmpeg), Path(result[key])); decoded.append(samples)
        finite = all(math.isfinite(value) for value in samples)
        peak = max(map(abs, samples), default=0.0); rms = math.sqrt(sum(value*value for value in samples) / max(1,len(samples)))
        reports[key] = {'frames': len(samples)//2, 'finite': finite, 'peak': peak, 'rms': rms,
            'signal_pass': finite and len(samples)>2000 and rms>1e-6,
            'frequency_diagnostic_only': {'a4_band': max(band(samples,f) for f in [438,440,442]), 'c4_band': max(band(samples,f) for f in [260,262,264])}}
    notes = [event for row in result['simulated']['capture']['rows'] for event in row['events'] if event['type']=='noteOn']
    intended = bool(notes) and all(event['note']==69 and event['channel']==1 for event in notes)
    count = min(map(len,decoded)); difference = [abs(decoded[0][i]-decoded[1][i]) for i in range(count)]
    report = {'pass': intended and all(item['signal_pass'] for item in reports.values()), 'audio': reports, 'captured_a4_note_events_pass': intended,
        'pcm_difference_diagnostic_only': {'samples': count, 'maximum': max(difference,default=0.0)},
        'subjective_quality': 'not_asserted', 'hardware': 'not_asserted', 'deadlineQualification': 'pending'}
    (result_path.parent/'audio-analysis.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'pass':report['pass'],'audioFiles':len(reports),'capturedA4Notes':len(notes),'subjectiveQuality':'not_asserted'}))
    return 0 if report['pass'] else 1


if __name__ == '__main__': raise SystemExit(main())
