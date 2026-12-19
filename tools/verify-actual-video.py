"""Independent decoded-output checks for run-actual-video-acceptance.ps1.

These prove file/placement invariants, not listening quality or physical A/V latency.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import numpy as np

parser=argparse.ArgumentParser();parser.add_argument('output',type=Path);parser.add_argument('--source',required=True);parser.add_argument('--ffmpeg');parser.add_argument('--ffprobe');parser.add_argument('--expect-h264',action='store_true');parser.add_argument('--dub-only',action='store_true');args=parser.parse_args()
ffmpeg=args.ffmpeg or shutil.which('ffmpeg');ffprobe=args.ffprobe or shutil.which('ffprobe');checks=[]
def run(arguments):
 return subprocess.run(arguments,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=120).stdout
def decode(file,extra):
 return run([ffmpeg,'-hide_banner','-nostdin','-v','error','-threads','2','-filter_threads','1','-i',str(file),*extra])
def check(name,passed,details=None):
 checks.append({'name':name,'pass':bool(passed),'details':details})
 if not passed:raise AssertionError(name)
def hashes(data):
 return [line.rsplit(',',1)[-1].strip() for line in data.decode().splitlines() if line and not line.startswith('#')]
def frames(file):return hashes(decode(file,['-an','-pix_fmt','yuv420p','-f','framemd5','pipe:1']))
def audio(file):return np.frombuffer(decode(file,['-map','0:a:0','-ar','48000','-ac','2','-c:a','pcm_f32le','-f','f32le','pipe:1']),dtype='<f4').reshape(-1,2)
def source_frames(start,crop):
 return hashes(run([ffmpeg,'-hide_banner','-nostdin','-v','error','-threads','2','-filter_threads','1','-ss',str(start),'-i',args.source,'-an','-vf',crop+'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=60','-frames:v','360','-pix_fmt','yuv420p','-f','framemd5','pipe:1']))
def lag(reference,generated):
 # FFT correlation over known +/-2048 sample lags, using both speech channels.
 x=reference.mean(axis=1).astype(np.float64);y=generated[:len(x)].mean(axis=1).astype(np.float64)
 size=1<<(len(x)+len(y)-1).bit_length();correlation=np.fft.irfft(np.fft.rfft(y,size)*np.conj(np.fft.rfft(x,size)),size)
 lags=np.arange(-2048,2049);best=int(lags[np.argmax(correlation[lags%size])]);return best,float(np.corrcoef(x,y)[0,1])
result={'source':args.source,'ffmpeg':ffmpeg,'ffprobe':ffprobe,'checks':checks,'audioQuality':'not_asserted','physicalAVLatency':'not_asserted','deadlineQualification':'deferred'}
def verify_original_edits():
 root=args.output;original=json.loads((root/'original-video.osproj').read_text(encoding='utf-8'));owner=next(t for t in original['tracks'] if t.get('linkedVideoOwner'));prepared=audio(owner['clips'][0]['filePath']);source=audio(args.source)
 check('imported source audio retains original decoded samples and adds only final picture padding',len(prepared)==1159200 and len(prepared)>=len(source) and np.max(np.abs(prepared[:len(source)]-source))<1e-7,{'preparedFrames':len(prepared),'sourceFrames':len(source),'maxError':float(np.max(np.abs(prepared[:len(source)]-source)))})
 reference=audio(root/'reference.wav');check('independent native mix has exact 14-second stereo bounds',reference.shape==(672000,2))
 expected=np.zeros_like(reference);expected[48000:7*48000]=prepared[2*48000:8*48000];expected[8*48000:14*48000]=prepared[8*48000:14*48000]
 gain=float(np.sum(reference.astype(np.float64)*expected)/np.sum(expected.astype(np.float64)**2));residual=float(np.max(np.abs(reference-expected*gain)))
 check('linked edit audio follows the same source offsets and gaps as picture',0<gain<=1.00001 and residual<2e-6,{'measuredGain':gain,'maxResidual':residual})
 for format in ['mp4','mkv']:
  folder=root/f'edited-{format}';movie=folder/f'video.{format}';probe=json.loads(run([ffprobe,'-v','error','-count_frames','-show_streams','-show_format','-of','json',str(movie)]));video=next(s for s in probe['streams'] if s['codec_type']=='video')
  check(f'{format}: 840 frames at 1080p60 with 14-second container duration',int(video['nb_read_frames'])==840 and video['width']==1920 and video['height']==1080 and video['avg_frame_rate']=='60/1' and abs(float(probe['format']['duration'])-14)<.02)
  if format=='mp4' and args.expect_h264:check('edited MP4 is H264 High profile, not a silent codec fallback',video['codec_name']=='h264' and video['profile']=='High')
  mix=audio(folder/'mix.wav');check(f'{format}: saved master mix equals independent native render',mix.shape==reference.shape and np.array_equal(mix,reference))
  delivered=audio(movie)
  if format=='mkv':check('Matroska muxed PCM equals actual master sample for sample',delivered.shape==mix.shape and np.array_equal(delivered,mix))
  else:
   best,correlation=lag(mix,delivered);check('edited AAC retains source alignment with separately counted final padding',best==0 and correlation>.98,{'lagSamples':best,'correlation':correlation,'paddingSamples':len(delivered)-len(mix)})
 black=hashes(run([ffmpeg,'-v','error','-f','lavfi','-i','color=black:s=1920x1080:r=60:d=1','-pix_fmt','yuv420p','-f','framemd5','pipe:1']))
 expected_frames=black+source_frames(2,'crop=1536:864:192:108:exact=1,')+black+source_frames(8,'')
 actual_frames=frames(root/'edited-mkv/video.mkv');different=[i for i,(a,b) in enumerate(zip(expected_frames,actual_frames)) if a!=b]
 check('all lossless edited frames match original source crop trim move and black gaps',len(actual_frames)==len(expected_frames)==840 and not different,{'differentFrames':len(different),'firstDifferences':different[:12]})
 small=[]
 for format in ['mp4','mkv']:
  data=decode(root/f'edited-{format}/video.{format}',['-an','-vf','scale=96:54','-pix_fmt','gray','-f','rawvideo','pipe:1']);small.append(np.frombuffer(data,dtype=np.uint8).reshape(840,54,96))
 errors=np.abs(small[0].astype(np.int16)-small[1]).mean(axis=(1,2));check('every lossy edited MP4 frame follows the independently verified picture sequence',float(errors.max())<5,{'maxFrameMeanPixelError':float(errors.max()),'meanPixelError':float(errors.mean())})
 copied=root/'copied-h264/video.mp4';original_hashes=frames(args.source);copied_hashes=frames(copied);check('unchanged H264 export preserves all 1449 original decoded picture frames',original_hashes==copied_hashes and len(copied_hashes)==1449)
 copied_mix=audio(root/'copied-h264/mix.wav');copied_audio=audio(copied);best,correlation=lag(copied_mix,copied_audio);check('copied H264 uses aligned DAW mix audio',best==0 and correlation>.98,{'lagSamples':best,'correlation':correlation,'paddingSamples':len(copied_audio)-len(copied_mix)})
 return original_hashes,copied_mix


def verify_stock_dub(root,original_hashes,copied_mix):
  placement=json.loads((root/'dub-placement.json').read_text())
  dubbed=root/'dubbed-h264/video.mp4'
  dub_mix=audio(root/'dubbed-h264/mix.wav')
  stem=audio(root/'dub-only.wav')
  start=round(placement['start']*48000);end=start+round(placement['duration']*48000)
  check('the accepted speech stem is audible only inside its inserted cue',
        np.any(np.abs(stem[start:end])>.01) and not np.any(stem[:start]) and not np.any(stem[end:]))
  delta=dub_mix.astype(np.float64)-copied_mix.astype(np.float64)
  error=float(np.max(np.abs(delta-stem)))
  check('the final DAW mix contains both the source and exactly one placed voice',error<2e-6,{'maxAbsoluteSampleError':error})
  best,correlation=lag(dub_mix,audio(dubbed))
  check('dubbed AAC matches the two-layer mix at zero sample lag',best==0 and correlation>.98,{'lagSamples':best,'correlation':correlation})
  check('all copied pictures survive the final dubbed MP4',frames(dubbed)==original_hashes)
try:
 root=args.output
 if args.dub_only:
  original_hashes=frames(args.source)
  check('reference movie contains all 1449 source pictures',len(original_hashes)==1449)
  copied_mix=audio(root/'reference-source.wav')
  check('reference source-only master spans the picture',copied_mix.shape==(1159200,2))
  original=audio(args.source).astype(np.float64)
  source_master=copied_mix[:len(original)].astype(np.float64)
  gain=float(np.sum(source_master*original)/np.sum(original*original))
  residual=float(np.max(np.abs(source_master-original*gain)))
  check('source-only master includes the movie soundtrack at a consistent level',
        0<gain<=1.00001 and residual<2e-6,{'measuredGain':gain,'maxResidual':residual})
 else:
  original_hashes,copied_mix=verify_original_edits()
 if args.dub_only or (root/'dub-placement.json').exists():
  verify_stock_dub(root,original_hashes,copied_mix)
 if (root/'overlap-placement.json').exists():
  from verify_overlap_delivery import verify_overlap
  verify_overlap(root,original_hashes,copied_mix,audio,frames,lag,check)
 if (root/'stereo-placement.json').exists():
  from verify_overlap_delivery import verify_stereo_pair
  verify_stereo_pair(root,original_hashes,copied_mix,decode,audio,frames,lag,check)
 evidence=json.loads((root/'result.json').read_text());check('original user video SHA256 is unchanged',hashlib.sha256(Path(args.source).read_bytes()).hexdigest()==evidence['sourceSha256'])
 result['pass']=True
except Exception as error:
 result['pass']=False;result['error']=str(error)
finally:
 (args.output/'decoded-checks.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
 print(json.dumps(result,indent=2))
if not result['pass']:raise SystemExit(1)
