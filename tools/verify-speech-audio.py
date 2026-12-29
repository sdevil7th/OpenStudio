"""File/identity checks only. Pronunciation, speaker quality and hardware are not asserted."""
import argparse
from array import array
import hashlib
import json
import math
from pathlib import Path
import struct
import subprocess
import sys

DONOR_DUB = 'क्या आपको मेरी आवाज़ साफ़ सुनाई दे रही है?'
DONOR_TARGETS = {
    'english': 'We’ll meet at the studio at six this evening.',
    'hindi': 'आज शाम छह बजे हम स्टूडियो में मिलेंगे।',
    'dub': DONOR_DUB,
    'replacement': DONOR_DUB,
}
DONOR_SHA256 = 'a69b824be05c96edf567439284662811090f4543f0dbba1de9fd00e53c6acdf0'
WORDS_SHA256 = hashlib.sha256(b'Gleason also performed in other media. He made the opening day roster.').hexdigest()


def decode(ffmpeg, file):
    data=file.read_bytes();at=12;fmt=None;size=None
    if data[:4]!=b'RIFF' or data[8:12]!=b'WAVE':
        raise ValueError('Expected RIFF WAVE')
    while at+8<=len(data):
        tag,count=struct.unpack_from('<4sI',data,at)
        if tag==b'fmt ':fmt=struct.unpack_from('<HHIIHH',data,at+8)
        if tag==b'data':size=count
        at+=8+count+(count&1)
    if fmt is None or size is None:raise ValueError('Incomplete WAVE')
    _,channels,rate,_,alignment,bits=fmt
    raw=subprocess.run([ffmpeg,'-v','error','-i',str(file),'-f','f32le','pipe:1'],capture_output=True,check=True).stdout
    samples=array('f');samples.frombytes(raw)
    if sys.byteorder!='little':samples.byteswap()
    return samples,{'channels':channels,'rate':rate,'bits':bits,'frames':size//alignment,'decodedFrames':len(samples)//channels}


def verify_donor(ffmpeg, root, fixture):
    """Check reference identity, language and script metadata, plus the actual four WAVs."""
    donor = fixture['donor']
    project = json.loads((root / 'speech.osproj').read_text(encoding='utf-8-sig'))
    document = project['productionDocument']
    paragraphs = document['narration']
    voices = {v['id']: v for v in document['voices']}
    cue = next(c for c in document['cues'] if c['id'] == fixture['dub']['dialoguePlacement']['cueId'])
    assigned = {take['id']: take['voiceId'] for take in cue['dialogue']['takes']}
    results = {}
    for name, text in DONOR_TARGETS.items():
        job = donor['takes'][name]
        file = Path(job['filePath'])
        data, info = decode(ffmpeg, file)
        ref = job['clone']
        transcript = ref['transcript']
        identity = (ref['id'] == job['voiceId'] == donor['id'] and ref['sha256'] == donor['voiceHash']
                    and ref['rights'] == 'permission' and transcript['language'] == 'en'
                    and transcript['sha256'] == WORDS_SHA256 and 'text' not in transcript)
        english = name == 'english'
        route = (job['language'] == ('English' if english else 'Hindi') and job['text'] == text
                 and job['provider'] == ('qwen3-local' if english else 'indicf5-local')
                 and job['generationPolicy'] in (('qwen-reference-text-seed42-max250-v1', 'qwen-reference-text-seed43-max250-v1')
                                                  if english else ('indicf5-reference-text-hi-v2',))
                 and job['endOfSpeech' if english else 'completed'] is True)
        if name in ('english', 'hindi'):
            saved = any(p.get('requestId') == job['requestId'] and p['text'] == text
                        and p['id'] == job['narration']['paragraphId'] for p in paragraphs)
        else:
            clip = fixture['superseded' if name == 'dub' else 'dub']
            voice = voices[assigned[clip['dialoguePlacement']['takeId']]]
            provenance = voice['speech']
            saved = (Path(voice['filePath']) == Path(clip['filePath']) == file
                     and provenance['requestId'] == clip['speechSynthesis']['requestId'] == job['requestId']
                     and provenance['sha256'] == job['sha256'] and provenance['clone']['id'] == donor['id']
                     and provenance['generationPolicy'] == job['generationPolicy']
                     and provenance['cue']['assignment']['language'] == 'hi' and provenance['text'] == text
                     and provenance['language'] == 'Hindi' and provenance['provider'] == 'indicf5-local')
        verified = (hashlib.sha256(file.read_bytes()).hexdigest() == job['sha256']
                    and info['channels'] == job['channels'] == 1 and info['rate'] == job['sampleRate'] == 24000
                    and info['frames'] == info['decodedFrames'] == round(job['duration'] * 24000)
                    and all(map(math.isfinite, data)) and max(map(abs, data), default=0) > 1e-6)
        results[name] = {**info, 'path': str(file), 'donorMatches': identity, 'languageAndScriptMetadata': route,
                         'savedIdentity': saved, 'verifiedAudio': verified, 'pass': identity and route and saved and verified}
    unique = (donor['takes'].keys() == DONOR_TARGETS.keys()
              and len({job['requestId'] for job in donor['takes'].values()}) == len(DONOR_TARGETS)
              and len({Path(job['filePath']) for job in donor['takes'].values()}) == len(DONOR_TARGETS)
              and donor['takes']['english']['sha256'] != donor['takes']['hindi']['sha256'])
    return {'pass': donor['excerptSha256'] == DONOR_SHA256 and unique and all(v['pass'] for v in results.values()),
            'files': results, 'pronunciation': 'not_asserted', 'speakerSimilarity': 'not_asserted'}


def verify_dub(ffmpeg, root, fixture):
    """Decode the delivered picture and sound independently of the DAW report."""
    delivery = root / 'delivery'
    movie = delivery / 'video.mkv'
    manifest = json.loads((delivery / 'delivery.json').read_text(encoding='utf-8-sig'))
    clip = fixture['dub']
    project = json.loads((root / 'speech.osproj').read_text(encoding='utf-8-sig'))
    cue = next(c for c in project['productionDocument']['cues'] if c['id'] == clip['dialoguePlacement']['cueId'])
    provider = clip['speechSynthesis']['provider']
    language = 'hi' if 'donor' in fixture else ('bn' if provider in ('indicf5-local', 'banglabox-local') else 'en')
    bengali = 'তুমি এখানে। ভেবেছিলাম তোমাকে আর কখনও দেখব না।' if provider == 'banglabox-local' else 'খবরটা সত্যি?'
    line = {'hi': DONOR_DUB, 'bn': bengali, 'en': 'Is the news true?'}[language]
    caption = (delivery / 'subtitles.srt').read_text(encoding='utf-8-sig').strip()
    # The review explicitly extends the initial four-second cue for a longer take.
    cue_end = 2.5 + max(4, fixture['superseded']['duration'], clip['duration'])
    seconds, millis = divmod(math.floor(cue_end * 1000 + .5), 1000)
    expected_caption = f'1\n00:00:02,500 --> 00:00:{seconds:02},{millis:03}\n{line}'
    items = manifest['includedItems']
    selected = (manifest['audioLanguage'] == language and cue['dialogue']['language'].lower() == language
                and cue['start'] == 2.5 and abs(cue['end'] - cue_end) < 1e-6 and cue['text'] == line
                and len(items) == 1 and items[0]['role'] == 'dialogue'
                and set(items[0]) == {'start', 'offset', 'duration', 'role'}
                and 'missingLines' not in manifest and manifest['missingLineCount'] == 0
                and items[0]['start'] == clip['startTime'] == 2.5
                and items[0]['offset'] == clip['offset'] == 0
                and abs(items[0]['duration'] - clip['duration']) < 1e-6
                and clip['filePath'] != fixture['superseded']['filePath'])
    probe = Path(ffmpeg).with_name('ffprobe' + Path(ffmpeg).suffix)
    frames = int(subprocess.check_output([
        probe, '-v', 'error', '-select_streams', 'v:0', '-count_frames',
        '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', movie]))

    def mono(file):
        raw = subprocess.check_output([ffmpeg, '-v', 'error', '-i', file, '-map', '0:a:0',
                                       '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1'])
        data = array('f')
        data.frombytes(raw)
        if sys.byteorder != 'little':
            data.byteswap()
        return data

    reference = mono(clip['filePath'])
    start = 120000
    end = start + round(clip['duration'] * 48000)
    reference = reference[:end - start]
    results = {}
    mix = mono(delivery / 'mix.wav')
    for name, data in [('mix.wav', mix), ('video.mkv', mono(movie))]:
        window = data[start:start + len(reference)]
        power = math.sqrt(sum(x*x for x in reference) * sum(x*x for x in window))
        correlation = sum(x*y for x, y in zip(reference, window)) / power if power else 0
        quiet = max(map(abs, data[:start-32] + data[end+32:]), default=0) < 1e-5
        passed = (len(data) == 12 * 48000 and all(map(math.isfinite, data)) and data == mix
                  and abs(len(reference) - (end - start)) <= 1 and correlation > .97 and quiet)
        results[name] = dict(samples=len(data), correlation=correlation, surroundingSilence=quiet, passed=passed)
    return {'pass': selected and frames == manifest['frameCount'] == 288 and caption == expected_caption
            and all(row['passed'] for row in results.values()), 'frames': frames, 'language': language,
            'captionMatches': caption == expected_caption, 'currentTakeOnly': selected, 'files': results}


def verify_direction(ffmpeg, root, fixture):
    """Check the unapproved alternative in the saved project without replacing the English mix."""
    direction = fixture['direction']
    sample = direction['sample']
    document = json.loads((root / 'speech.osproj').read_text(encoding='utf-8-sig'))['productionDocument']
    active = fixture['dub']['dialoguePlacement']
    cue = next(c for c in document['cues'] if c['id'] == active['cueId'])
    dialogue = cue['dialogue']
    take = next(t for t in dialogue['takes'] if t['id'] == direction['takeId'])
    voice = next(v for v in document['voices'] if v['id'] == take['voiceId'])
    origin = voice['design']['origin']
    retained = Path(voice['filePath'])
    data, info = decode(ffmpeg, retained)
    unchanged = (len(dialogue['takes']) == 3 and dialogue['status'] == 'approved'
                 and dialogue['accepted']['takeId'] == active['takeId'] != take['id']
                 and fixture['superseded']['dialoguePlacement']['takeId'] != take['id'])
    identity = (origin['provider'] == 'qwen3-voice-design' and origin['designId'] == sample['id']
                and origin['descriptionHash'] == sample['descriptionHash'] and sample['language'] == 'en'
                and hashlib.sha256(cue['text'].encode('utf-8')).hexdigest() == origin['scriptHash'] == sample['scriptHash']
                and Path(direction['filePath']) == retained != Path(sample['filePath'])
                and hashlib.sha256(retained.read_bytes()).hexdigest() == origin['sampleSha256'] == sample['sha256'])
    audio = (info['channels'] == 1 and info['rate'] == sample['sampleRate'] == 24000
             and info['frames'] == info['decodedFrames'] == round(take['duration'] * 24000)
             and all(map(math.isfinite, data)) and max(map(abs, data), default=0) > 1e-6)
    return {**info, 'path': str(retained), 'approvalUnchanged': unchanged, 'verifiedIdentity': identity,
            'verifiedAudio': audio, 'pass': unchanged and identity and audio, 'emotion': 'not_asserted'}


def verify_workspace(ffmpeg, root, fixture):
    generated = fixture['generated']
    clip = fixture['stock']
    rate = clip['sampleRate']
    end = round((clip['startTime'] + clip['duration']) * rate)
    source_path = Path(generated['filePath'])
    source, source_info = decode(ffmpeg, source_path)
    source_pass = (source_info['rate'] == rate and source_info['decodedFrames'] == round(clip['duration'] * rate)
                   and hashlib.sha256(source_path.read_bytes()).hexdigest() == generated['sha256']
                   and all(map(math.isfinite, source)) and max(map(abs, source), default=0) > 1e-6)
    exports = {}
    samples = []
    for label in ('initial-stock', 'recalled-stock'):
        route = json.loads((root / (label + '_render_route_report.json')).read_text(encoding='utf-8-sig'))
        audio, info = decode(ffmpeg, root / (label + '.wav'))
        verified = (route['clipCount'] == 1 and route['clips'][0]['clipId'] == clip['id']
                    and route['clips'][0]['startTime'] == clip['startTime']
                    and route['actualSampleRate'] == rate and info['rate'] == rate
                    and info['channels'] == 2 and info['frames'] == info['decodedFrames'] == end
                    and all(map(math.isfinite, audio)) and max(map(abs, audio), default=0) > 1e-6)
        exports[label] = {**info, 'pass': verified}
        samples.append(audio)
    report = {'pass': source_pass and all(row['pass'] for row in exports.values()) and samples[0] == samples[1],
              'source': {**source_info, 'pass': source_pass}, 'exports': exports,
              'recallPCMIdentical': samples[0] == samples[1], 'subjectiveQuality': 'not_asserted'}
    if 'superseded' in fixture:
        report['dub'] = verify_dub(ffmpeg, root, fixture)
        report['pass'] = report['pass'] and report['dub']['pass']
    if 'donor' in fixture:
        report['donor'] = verify_donor(ffmpeg, root, fixture)
        report['pass'] = report['pass'] and report['donor']['pass']
    if 'direction' in fixture:
        report['direction'] = verify_direction(ffmpeg, root, fixture)
        report['pass'] = report['pass'] and report['direction']['pass']
    (root / 'audio-analysis.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))
    return 0 if report['pass'] else 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--native')
    parser.add_argument('--ui', required=True)
    parser.add_argument('--ffmpeg', required=True)
    parser.add_argument('--donor-review', action='store_true')
    parser.add_argument('--direction-review', action='store_true')
    args = parser.parse_args()
    root=Path(args.ui)
    fixture=json.loads((root/'fixture.json').read_text(encoding='utf-8'))
    if args.donor_review and not {'stock', 'donor', 'dub', 'superseded'} <= fixture.keys():
        parser.error('Expected the complete donor narration and picture review fixture.')
    if args.direction_review and not {'stock', 'direction', 'dub', 'superseded'} <= fixture.keys():
        parser.error('Expected the complete line performance and picture review fixture.')
    if 'stock' in fixture:
        return verify_workspace(args.ffmpeg, root, fixture)
    if not args.native:
        parser.error('--native is required for a legacy speech-cue fixture')
    native=json.loads(Path(args.native).read_text(encoding='utf-8-sig'))
    recall=json.loads((root/'recall-artifacts.json').read_text(encoding='utf-8'))
    source=native['generated']['job'];ui=fixture['generated'];reports={};decoded={}
    for label,path,rate,channels,frames,sha in [
        ('native',source['filePath'],source['sampleRate'],source['channels'],round(source['duration']*source['sampleRate']),source['sha256']),
        ('packaged-source',ui['filePath'],ui['sampleRate'],ui['channels'],round(ui['duration']*ui['sampleRate']),ui['sha256']),
        ('export',fixture['exported'],48000,2,round(fixture['end']*48000),None),
        ('recall-export',recall['recalled'],48000,2,round(fixture['end']*48000),None),
    ]:
        file=Path(path);samples,info=decode(args.ffmpeg,file);decoded[label]=samples
        finite=all(math.isfinite(v) for v in samples);peak=max(map(abs,samples),default=0)
        passed=finite and peak>1e-6 and info['channels']==channels and info['rate']==rate and info['frames']==frames and info['decodedFrames']==frames
        identity=sha is None or hashlib.sha256(file.read_bytes()).hexdigest()==sha
        reports[label]={**info,'path':str(file),'finite':finite,'peak_diagnostic_only':peak,'identity':identity,'pass':passed and identity}
    a,b=decoded['export'],decoded['recall-export'];difference=max((abs(x-y) for x,y in zip(a,b)),default=0)
    report={'pass':all(v['pass'] for v in reports.values()),'files':reports,'exportRecallPCM_diagnostic_only':{'samples':min(len(a),len(b)),'maximum':difference},'pronunciation':'not_asserted','subjectiveQuality':'not_asserted','hardware':'not_asserted','deadlineQualification':'pending'}
    (root/'audio-analysis.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8');print(json.dumps({'pass':report['pass'],'files':len(reports),'pronunciation':'not_asserted'}));return 0 if report['pass'] else 1


if __name__=='__main__':raise SystemExit(main())
