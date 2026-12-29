"""One offline feasibility probe, never imported by OpenStudio production code.

Only the mixture and declared note score enter separation. Isolated fixture stems
are QA oracles, used after rendering for diagnostics, never to form the masks.
"""
import argparse
from dataclasses import asdict, dataclass
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import time
import tracemalloc

os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
import numpy as np
import scipy
from scipy import signal
from scipy.optimize import nnls
import soundfile as sf

RATE, FFT, HOP = 48000, 4096, 512
ARRAY_BUDGET = 256 * 1024 * 1024


class Unsupported(ValueError):
    pass


class Cancelled(RuntimeError):
    pass


@dataclass(frozen=True)
class Note:
    id: str
    pitch: int
    start: float
    end: float


def validate(audio, notes, target, start, end, shift):
    if audio.dtype != np.float32 or audio.ndim != 2 or not 1 <= audio.shape[1] <= 2:
        raise Unsupported('Need mono/stereo float32 audio')
    if not 0 < len(audio) <= RATE * 8 or not np.isfinite(audio).all():
        raise Unsupported('Need finite audio of at most eight seconds')
    if len(notes) != 2 or len({n.id for n in notes}) != len(notes):
        raise Unsupported('Need exactly two distinct scored notes')
    duration = len(audio) / RATE
    for note in notes:
        if not 21 <= note.pitch <= 108 or not 0 <= note.start < note.end <= duration:
            raise Unsupported('Invalid scored note')
    selected = next((note for note in notes if note.id == target), None)
    if selected is None or not all(math.isfinite(v) for v in [start, end, shift]) or not selected.start <= start < end <= selected.end or abs(shift) > 4:
        raise Unsupported('Invalid target, edit interval or relative shift')
    frames = math.ceil(len(audio) / HOP) + 1
    # Conservative planned NumPy-array accounting, not a process/FFT heap cap.
    planned = audio.nbytes * 8 + (FFT // 2 + 1) * frames * (audio.shape[1] * 8 * 3 + 8 * 8)
    if planned > ARRAY_BUDGET:
        raise Unsupported('Array estimate exceeds research budget')
    return notes.index(selected), planned


def separate(audio, notes, target, cancel=lambda: False):
    """Fixed templates from isolated portions of this mixture, then linked mask."""
    def checkpoint():
        if cancel():
            raise Cancelled('Research job cancelled before publication')
    checkpoint()
    _, times, spectrum = signal.stft(audio.T, fs=RATE, nperseg=FFT,
                                     noverlap=FFT-HOP, boundary='zeros', padded=True)
    magnitude = np.mean(np.abs(spectrum), axis=0)
    active = np.asarray([(times >= n.start) & (times <= n.end) for n in notes])
    templates, support = [], []
    for index, note in enumerate(notes):
        alone = active[index] & (active.sum(axis=0) == 1) & (times >= note.start+.1) & (times <= note.end-.1)
        if np.count_nonzero(alone) < 6:
            raise Unsupported(f'{note.id}: no isolated template support; shared-note ownership is ambiguous')
        template = np.median(magnitude[:, alone], axis=1).astype(np.float64)
        norm = np.linalg.norm(template)
        if norm <= 1e-8:
            raise Unsupported(f'{note.id}: template is silent')
        templates.append(template / norm)
        support.append({'note': note.id, 'isolatedFrames': int(alone.sum())})
    basis = np.stack(templates, axis=1)
    wanted = np.zeros_like(magnitude, dtype=np.float64)
    fitted = np.zeros_like(wanted)
    for frame in range(len(times)):
        checkpoint()
        ids = np.flatnonzero(active[:, frame])
        if not len(ids):
            continue
        coefficients, _ = nnls(basis[:, ids], magnitude[:, frame], maxiter=100)
        parts = basis[:, ids] * coefficients[None, :]
        fitted[:, frame] = parts.sum(axis=1)
        if target in ids:
            wanted[:, frame] = parts[:, np.flatnonzero(ids == target)[0]]
    mask = (wanted / np.maximum(np.maximum(fitted, magnitude), 1e-12)).astype(np.float32)
    np.clip(mask, 0, 1, out=mask)
    _, component = signal.istft(spectrum * mask[None, :, :], fs=RATE, nperseg=FFT,
                                noverlap=FFT-HOP, boundary=True)
    component = np.ascontiguousarray(component[:, :len(audio)].T, dtype=np.float32)
    checkpoint()
    diagnostic = {'support': support, 'maskMin': float(mask.min()), 'maskMax': float(mask.max()),
                  'magnitudeFitRelativeError_diagnostic_only': float(np.linalg.norm(fitted-magnitude) / max(1e-12, np.linalg.norm(magnitude)))}
    return component, diagnostic


def shift_audio(helper, audio, semitones, directory, label):
    source, output = directory / f'{label}-input.f32', directory / f'{label}-output.f32'
    if source.exists() or output.exists():
        raise FileExistsError('Research artifacts are immutable; use a fresh output folder')
    audio.astype('<f4').tofile(source)
    run = subprocess.run([str(helper), str(source), str(output), str(len(audio)),
                          str(audio.shape[1]), str(RATE), str(semitones), '256'],
                         capture_output=True, text=True, check=True, timeout=60)
    report = json.loads(run.stdout)
    shifted = np.fromfile(output, dtype='<f4').reshape(audio.shape)
    if not np.isfinite(shifted).all():
        raise ValueError('Native shift produced nonfinite audio')
    return shifted, report


def render(audio, notes, target, start, end, semitones, helper, directory, label, cancel=lambda: False):
    index, planned = validate(audio, notes, target, start, end, semitones)
    if cancel():
        raise Cancelled('Research job cancelled before publication')
    if semitones == 0:
        output, native = shift_audio(helper, audio, 0, directory, label)
        return output, {'native': native, 'plannedArrayBytes': planned, 'noOpBypass': True}, None
    component, diagnostics = separate(audio, notes, index, cancel)
    shifted, native = shift_audio(helper, component, semitones, directory, label)
    if cancel():
        raise Cancelled('Research job cancelled before publication')
    first, last = round(start * RATE), round(end * RATE)
    # The untouched source remains authoritative, including its residual/stereo.
    # Only this explicit edit interval is written; 20 ms shoulders are inside it.
    envelope = np.ones(last-first, dtype=np.float32)
    shoulder = min(round(.02 * RATE), len(envelope)//2)
    envelope[:shoulder] = np.linspace(0, 1, shoulder, dtype=np.float32)
    envelope[-shoulder:] = np.linspace(1, 0, shoulder, dtype=np.float32)
    output = audio.copy()
    output[first:last] += envelope[:, None] * (shifted[first:last] - component[first:last])
    return output, {**diagnostics, 'native': native, 'plannedArrayBytes': planned,
                    'editStartFrame': first, 'editEndFrame': last, 'shoulderFramesInsideEdit': shoulder}, component


def tone(note, frames, pan, changing=False, harmonic_override=None):
    time_axis = np.arange(frames, dtype=np.float64) / RATE
    local = time_axis-note.start
    envelope = np.minimum(1, np.maximum(0, np.minimum(local, note.end-time_axis))/.04)
    frequency = 440 * 2**((note.pitch-69)/12)
    wave = np.zeros(frames, dtype=np.float64)
    for harmonic in range(1, 9):
        amplitude = .09 / harmonic**1.5
        if harmonic_override and harmonic in harmonic_override:
            amplitude = harmonic_override[harmonic]
        if changing:
            mix = np.clip((time_axis-1.1)/.2, 0, 1)
            amplitude = amplitude * (1 + mix * (2 if harmonic % 2 == 0 else -.5))
        wave += amplitude * np.sin(2*np.pi*frequency*harmonic*local)
    return (envelope[:, None] * wave[:, None] * np.asarray(pan)[None, :]).astype(np.float32)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--helper', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    helper, root = args.helper.resolve(), args.output.resolve()
    root.mkdir(parents=True, exist_ok=False)
    checks, cases = [], []
    def check(name, passed):
        checks.append({'name': name, 'pass': bool(passed)})
    tracemalloc.start()
    started = time.perf_counter()
    for name, changing in [('sparse-third', False), ('changing-timbre-third', True)]:
        directory = root / name
        directory.mkdir()
        notes = [Note('edited', 60, .2, 3.2), Note('unchanged', 64, .8, 3.8)]
        stems = [tone(notes[0], 4*RATE, [.9,.45], changing), tone(notes[1], 4*RATE, [.4,.85])]
        audio = stems[0] + stems[1]
        source_hash = hashlib.sha256(audio.tobytes()).hexdigest()
        sf.write(directory/'original.wav', audio, RATE, subtype='FLOAT')
        (directory/'score.json').write_text(json.dumps([asdict(n) for n in notes], indent=2)+'\n', encoding='utf-8')
        for i, stem in enumerate(stems):
            sf.write(directory/f'qa-only-stem-{i}.wav', stem, RATE, subtype='FLOAT')
        for semitones in [0, 4, -4]:
            label = f'shift-{semitones:+d}'
            output, diagnostics, component = render(audio, notes, 'edited', 1.2, 2.7, semitones, helper, directory, label)
            path = directory / f'{label}.wav'
            sf.write(path, output, RATE, subtype='FLOAT')
            recalled, rate = sf.read(path, dtype='float32', always_2d=True)
            first, last = round(1.2*RATE), round(2.7*RATE)
            check(f'{name}/{label}/file-shape-finite', recalled.shape == audio.shape and rate == RATE and np.isfinite(recalled).all())
            check(f'{name}/{label}/source-immutable', hashlib.sha256(audio.tobytes()).hexdigest() == source_hash)
            check(f'{name}/{label}/outside-edit-exact', np.array_equal(recalled[:first], audio[:first]) and np.array_equal(recalled[last:], audio[last:]))
            check(f'{name}/{label}/relative-shift-recorded', diagnostics['native']['relativeSemitones'] == semitones)
            if semitones == 0:
                check(f'{name}/{label}/explicit-no-op-exact', np.array_equal(audio, recalled) and diagnostics['native']['branch'] == 'explicit-no-op-copy')
            else:
                check(f'{name}/{label}/requested-edit-is-nonzero', np.max(np.abs(recalled[first:last]-audio[first:last])) > 1e-5)
                # Ground-truth stems are consulted only here, after the candidate.
                core = slice(first+960, last-960)
                diagnostics['separationRelativeError_diagnostic_only'] = float(np.linalg.norm(component[core]-stems[0][core])/np.linalg.norm(stems[0][core]))
                other = stems[1][core].astype(np.float64).ravel()
                error = (component[core]-stems[0][core]).astype(np.float64).ravel()
                diagnostics['unchangedNoteProjection_diagnostic_only'] = float(np.dot(error, other)/np.dot(other, other))
                sf.write(directory/f'{label}-isolated-estimate.wav', component, RATE, subtype='FLOAT')
            cases.append({'case': name, 'relativeSemitones': semitones, 'path': str(path), 'sourceSHA256': source_hash,
                          'diagnostics': diagnostics, 'subjectiveQuality': 'not_asserted'})
        try:
            render(audio, notes, 'edited', 1.2, 2.7, 4, helper, directory, 'cancelled', cancel=lambda: True)
            check(f'{name}/cancellation', False)
        except Cancelled:
            check(f'{name}/cancellation', not (directory/'cancelled-output.f32').exists())
        polls = [0]
        def cancel_during_fit():
            polls[0] += 1
            return polls[0] >= 8
        try:
            render(audio, notes, 'edited', 1.2, 2.7, 4, helper, directory, 'cancelled-during-fit', cancel=cancel_during_fit)
            check(f'{name}/cancellation-during-fit', False)
        except Cancelled:
            check(f'{name}/cancellation-during-fit', polls[0] == 8 and not (directory/'cancelled-during-fit-input.f32').exists())
        try:
            validate(np.zeros((RATE*8+1,2), dtype=np.float32), notes, 'edited', 1.2, 2.7, 4)
            check(f'{name}/duration-bound', False)
        except Unsupported:
            check(f'{name}/duration-bound', True)
        for label, invalid_notes, invalid_start, invalid_shift in [
            ('missing-note', [notes[0]], 1.2, 4),
            ('third-note', notes+[Note('third',67,.4,3.8)], 1.2, 4),
            ('outside-note', notes, .1, 4),
            ('nonfinite-shift', notes, 1.2, float('nan')),
            ('unsupported-shift', notes, 1.2, 5),
        ]:
            try:
                validate(audio, invalid_notes, 'edited', invalid_start, 2.7, invalid_shift)
                check(f'{name}/{label}-rejected', False)
            except Unsupported:
                check(f'{name}/{label}-rejected', True)
    # Two distinct source decompositions yield the same mixture and score. A
    # waveform-only estimate cannot know which overlapping partial belongs where.
    directory = root/'synchronous-octave'
    directory.mkdir()
    notes = [Note('lower', 48, .2, 3.8), Note('upper', 60, .2, 3.8)]
    a = tone(notes[0], 4*RATE, [1,1], harmonic_override={2:.04})
    b = tone(notes[1], 4*RATE, [1,1], harmonic_override={1:.06})
    alternative_a = tone(notes[0], 4*RATE, [1,1], harmonic_override={2:.07})
    alternative_b = tone(notes[1], 4*RATE, [1,1], harmonic_override={1:.03})
    audio = a+b
    ambiguity_error = float(np.max(np.abs(audio-(alternative_a+alternative_b))))
    check('synchronous-octave/same-mixture-different-ownership', ambiguity_error < 5e-8 and np.max(np.abs(a-alternative_a)) > .01)
    sf.write(directory/'original.wav', audio, RATE, subtype='FLOAT')
    for name, data in [('a',a),('b',b),('alternative-a',alternative_a),('alternative-b',alternative_b)]:
        sf.write(directory/f'qa-only-{name}.wav', data, RATE, subtype='FLOAT')
    try:
        render(audio, notes, 'lower', 1.2, 2.7, 4, helper, directory, 'must-reject')
        check('synchronous-octave/ambiguous-ownership-rejected', False)
        reason = 'Unexpected acceptance'
    except Unsupported as error:
        reason = str(error)
        check('synchronous-octave/ambiguous-ownership-rejected', 'isolated template' in reason)
    cases.append({'case':'synchronous-octave', 'status':'unsupported', 'reason':reason,
                  'sameMixtureDifference_diagnostic_only':ambiguity_error, 'subjectiveQuality':'not_asserted'})
    # The standalone shifter is also a strict file boundary, not an app bridge.
    native_checks = root/'native-contracts'
    native_checks.mkdir()
    raw = native_checks/'valid.f32'
    np.zeros((64,2),dtype='<f4').tofile(raw)
    for label, frame_count, channels, rate, shift in [
        ('oversized',384001,2,48000,4), ('bad-rate',64,2,96000,4),
        ('bad-channels',64,3,48000,4), ('bad-shift',64,2,48000,5),
        ('truncated',65,2,48000,4),
    ]:
        destination=native_checks/f'{label}.f32'
        rejected=subprocess.run([str(helper),str(raw),str(destination),str(frame_count),str(channels),str(rate),str(shift),'256'],capture_output=True,timeout=10)
        check(f'native/{label}-rejected',rejected.returncode!=0 and not destination.exists())
    peak = tracemalloc.get_traced_memory()[1]
    report = {'pass': all(c['pass'] for c in checks), 'checks':checks, 'cases':cases,
              'prototype':'same-mixture-template-nnls-residual-signalsmith-v1',
              'decision':'no-production-promotion; limited isolated-template prerequisite and audition pending',
              'sourceRate':RATE, 'arrayBudgetBytes':ARRAY_BUDGET,
              'pythonTracedPeakBytes_diagnostic_only':peak,
              'serviceSeconds_diagnostic_only':time.perf_counter()-started,
              'nativeHelperSHA256':hashlib.sha256(helper.read_bytes()).hexdigest(),
              'numpy':np.__version__, 'scipy':scipy.__version__, 'soundfile':sf.__version__,
              'referenceStemsUsedForRendering':False, 'automaticTranscription':'not_asserted',
              'subjectiveQuality':'not_asserted', 'hardware':'not_asserted', 'deadlineQualification':'pending'}
    report['artifactsSHA256'] = {str(file.relative_to(root)):hashlib.sha256(file.read_bytes()).hexdigest()
                                for file in root.rglob('*') if file.is_file()}
    (root/'result.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({'pass':report['pass'], 'checks':len(checks), 'decision':report['decision'], 'subjectiveQuality':'not_asserted'}))
    return 0 if report['pass'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
