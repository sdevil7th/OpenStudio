"""Decoded media oracle shared with verify-actual-video.py, using 48 kHz stereo."""
import hashlib
import json
from pathlib import Path

import numpy as np


def longest_quiet_gap(samples, start, end):
    # Ten-millisecond windows within the two measured word starts, excluding
    # ordinary leading and trailing silence in each generated WAV.
    window = 480
    span = samples[round(start*48000):round(end*48000)].mean(axis=1, dtype=np.float64)
    windows = span[:len(span)//window*window].reshape(-1, window)
    rms = np.sqrt(np.mean(windows**2, axis=1))
    current = longest = 0
    for quiet in rms < .003:
        current = current + 1 if quiet else 0
        longest = max(longest, current)
    return longest * .01


def verify_overlap(root, original_pictures, source_mix, audio, frames, lag, check):
    report = json.loads((root / 'overlap-placement.json').read_text(encoding='utf-8'))
    speakers = report['speakers']
    check('two different speaker identities and reference files were used',
          [row['name'] for row in speakers] == ['Mira', 'Rowan']
          and len({row['filePath'] for row in speakers}) == 2)
    gaps = []
    for source in [report['baseline'], speakers[0]]:
        boundaries = {w['word'].lower():w['at'] for w in source['speech']['wordOnsets']}
        gaps.append(longest_quiet_gap(audio(source['filePath']), boundaries['me'], boundaries['at']))
    check('the requested word pause produces additional silence in the decoded speech signal',
          gaps[1]-gaps[0] >= .35, {'neutralGapSeconds':gaps[0], 'directedGapSeconds':gaps[1]})
    verify_layers(root,speakers,source_mix,original_pictures,audio,frames,lag,check,'overlap-h264','')


def verify_layers(root,speakers,source_mix,original_pictures,audio,frames,lag,check,folder,stem_prefix):
    stems = []
    ranges = []
    for row in speakers:
        recording = Path(row['filePath'])
        digest = hashlib.sha256(recording.read_bytes()).hexdigest()
        attribution = row.get('speech') or row['take']['alignment']
        check(row['name'] + ' source matches its retained timing identity',
              digest == attribution.get('sha256', attribution.get('sourceSha256')))
        clip = row['clip']
        start = round(clip['start'] * 48000)
        end = start + round(clip['duration'] * 48000)
        stem = audio(root / (stem_prefix + row['name'] + '.wav')).astype(np.float64)
        stems.append(stem)
        ranges.append((start, end))
        ref = audio(recording).mean(axis=1, dtype=np.float64)
        signal = stem[start:end].mean(axis=1)
        # FFmpeg and the host use different sample-rate converters. Compare actual
        # decoded speech at the scheduled sample, allowing converter edge samples.
        length = min(len(ref), len(signal))
        correlation = float(np.corrcoef(ref[8:length-8], signal[8:length-8])[0, 1])
        local_lags = range(-4, 5)
        peak_lag = max(local_lags, key=lambda offset: float(np.dot(
            ref[8:length-8], signal[8+offset:length-8+offset])))
        check(row['name'] + ' stem matches its independent input at its scheduled sample',
              stem.shape == source_mix.shape and abs(len(ref) - len(signal)) <= 1
              and np.max(np.abs(signal)) > .01 and correlation > .985 and peak_lag == 0
              and not np.any(stem[:start]) and not np.any(stem[end:]),
              {'startFrame':start, 'endFrame':end, 'referenceCorrelation':correlation, 'peakLagSamples':peak_lag})
    begin, end = max(r[0] for r in ranges), min(r[1] for r in ranges)
    overlapping = np.logical_and.reduce([np.max(np.abs(stem[begin:end]), axis=1) > .002 for stem in stems])
    check('both actual voices are simultaneously audible inside the overlap',
          end > begin and int(overlapping.sum()) > 480,
          {'overlappingFrames':end-begin, 'bothAboveThresholdFrames':int(overlapping.sum())})
    mix = audio(root / folder / 'mix.wav').astype(np.float64)
    intended = source_mix.astype(np.float64) + stems[0] + stems[1]
    residual = np.abs(mix - intended)
    check('source plus both correctly attributed stems reconstructs the published master',
          float(residual.max()) < 2e-6,
          {'allFrames':len(mix), 'maxSampleError':float(residual.max()),
           'maxErrorInOverlap':float(residual[begin:end].max())})
    delivered = root / folder / 'video.mp4'
    muxed = audio(delivered)
    displacement, correlation = lag(mix, muxed)
    local_lag, local_correlation = lag(mix[begin:end], muxed[begin:end])
    check('delivered AAC stays aligned throughout the mix and inside simultaneous dialogue',
          displacement == local_lag == 0 and correlation > .98 and local_correlation > .97,
          {'lagSamples':displacement, 'correlation':correlation,
           'overlapLagSamples':local_lag, 'overlapCorrelation':local_correlation,
           'trailingPaddingFrames':len(muxed)-len(mix)})
    check('every original picture survives the final two-character MP4',
          frames(delivered) == original_pictures)


def verify_stereo_pair(root, original_pictures, source_mix, decode, audio, frames, lag, check):
    report = json.loads((root/'stereo-placement.json').read_text(encoding='utf-8'))
    recording = Path(report['recording'])
    capture = audio(recording)
    check('authored stereo recording has the verified digest and four seconds at 48 kHz',
          hashlib.sha256(recording.read_bytes()).hexdigest() == report['digest'] and capture.shape == (192000,2))

    def mono(file):
        return np.frombuffer(decode(file,['-map','0:a:0','-ar','48000','-ac','1','-f','f32le','pipe:1']),dtype='<f4')

    for expected, speaker in zip(report['chars'], report['speakers'], strict=True):
        original = mono(expected['file'])
        extracted = mono(speaker['filePath'])
        start = round((expected['start']-report['timelineOrigin'])*48000)
        end = start + round(expected['duration']*48000)
        channel = expected['channel']
        source = capture[start:end,channel]
        check(speaker['name']+' microphone assignment and source window reproduce the authored reference',
              np.array_equal(original, source) and not np.any(capture[:start,channel]) and not np.any(capture[end:,channel])
              and speaker['channelSource']['sourceStartFrame']==start and speaker['channelSource']['sourceFrameCount']==end-start)
        error = float(np.max(np.abs(source-extracted))) if len(source)==len(extracted) else None
        check(speaker['name']+' retained mono file matches only the intended microphone',
              error is not None and error < 2e-7,
              {'sourceChannel':channel,'startFrame':start,'frames':len(source),'monoFrames':len(extracted),'maxSampleError':error})
    verify_layers(root,report['speakers'],source_mix,original_pictures,audio,frames,lag,check,'stereo-h264','stereo-')
