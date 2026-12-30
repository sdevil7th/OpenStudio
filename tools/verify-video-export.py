from pathlib import Path
import subprocess, json, argparse, numpy as np
parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);parser.add_argument('--source-folder',default='output/review/video-p03-fixtures')
parser.add_argument('--ffmpeg',type=Path,default=Path('tools/ffmpeg-runtime/ffmpeg.exe'));parser.add_argument('--hevc50',type=Path);args=parser.parse_args()
root=Path(args.output).resolve(); f=str(args.ffmpeg.resolve())
def dec(file,video=False):
 args=['-map','0:v:0','-pix_fmt','rgb24','-f','rawvideo'] if video else ['-map','0:a:0','-c:a','pcm_f32le','-f','f32le']
 p=subprocess.run([f,'-v','error','-i',str(file)]+args+['pipe:1'],check=True,capture_output=True)
 return np.frombuffer(p.stdout,dtype=np.uint8 if video else '<f4')
checks=[]
def check(name,value,details=None):
 checks.append(dict(name=name,pass_=bool(value),details=details))
ref=dec(root/'reference.wav').reshape(-1,2)
for name,fmt in [('edited-mkv','mkv'),('edited-mp4','mp4')]:
 folder=root/name;report=json.loads((folder/'delivery.json').read_text(encoding='utf-8-sig'));wav=dec(folder/'mix.wav').reshape(-1,2);pcm=dec(folder/f'video.{fmt}').reshape(-1,2)
 check(name+' publishes only delivery files', {entry.name for entry in folder.iterdir()} ==
       {'delivery.json',report['videoFile'],report['mixFile'],*report['stemFiles'],*report['subtitleFiles']})
 check(name+' actual master PCM equals separate native master render',wav.shape==ref.shape and np.max(np.abs(wav-ref))<1e-7,dict(samples=len(wav),maxError=float(np.max(np.abs(wav-ref)))))
 if fmt=='mkv':check('muxed lossless PCM exact',pcm.shape==wav.shape and np.array_equal(pcm,wav),dict(samples=len(pcm)))
 else:
  n=min(len(pcm),len(wav))-64
  scores=[float(np.sum(pcm[32+lag:32+lag+n,0]*wav[32:32+n,0])) for lag in range(-16,17)]
  lag=int(np.argmax(scores))-16
  check('AAC decoded sample alignment retains zero encoder delay',lag==0,dict(bestLag=lag,decodedSamples=len(pcm),masterSamples=len(wav),paddingSamples=len(pcm)-len(wav)))
 pixels=dec(folder/f'video.{fmt}',True).reshape(-1,360,640,3)
 check(name+' exact output frame count',len(pixels)==103,len(pixels))
 colorOK=True
 for i,frame in enumerate(pixels):
  t=i/25;c=frame[180,320].astype(int)
  if t<1 or t>=3.5:ok=c.max()<8
  elif t<2:ok=c[0]>220 and c[1:].max()<20
  else:ok=c[2]>220 and c[:2].max()<20
  colorOK=bool(colorOK and ok)
 check(name+' every decoded frame matches crop overlap priority and black gaps/tail',colorOK)
 check(name+' cropped picture fitted with black bars',bool(pixels[30,180,10].max()<8))
 srt=(folder/'subtitles.srt').read_text(encoding='utf-8-sig');check(name+' SRT exact timeline', '00:00:00,500 --> 00:00:01,500' in srt and 'Delivery test' in srt)
 stem=dec(folder/'stem-01.wav').reshape(-1,2);check(name+' stem shares master bounds',len(stem)==len(wav))
 # Spectral projections from steady regions confirm muted source 300 Hz is absent.
 def amplitude(t,freq):
  a=wav[int(t*48000):int((t+.1)*48000),0];return float(abs(np.dot(a,np.exp(-2j*np.pi*freq*np.arange(len(a))/48000)))*2/len(a))
 check(name+' mix layers 44.1k source and linked audio without muted 300Hz source',amplitude(.6,1000)>.01 and amplitude(1.4,500)>.01 and amplitude(2.2,300)<1e-5,dict(layer1000=amplitude(.6,1000),linked500=amplitude(1.4,500),muted300=amplitude(2.2,300)))
 check(name+' trailing master silence retained to explicit end',np.max(np.abs(wav[int(3*48000):]))<1e-7)
if (root/'fx-mkv/video.mkv').exists():
 fx=dec(root/'fx-mkv/video.mkv').reshape(-1,2);fxref=dec(root/'fx-reference.wav').reshape(-1,2);fxmix=dec(root/'fx-mkv/mix.wav').reshape(-1,2)
 check('lookahead FX mux equals independent native FX render',fx.shape==fxref.shape and np.max(np.abs(fx-fxref))<1e-7,dict(samples=len(fx),maxError=float(np.max(np.abs(fx-fxref)))))
 check('lookahead FX mux preserves prepared mix exactly',np.array_equal(fx,fxmix))
source=(Path(args.source_folder)/'blue.mp4').resolve();copied=root/'copied/video.mp4'
check('stream copy retains every decoded picture byte',np.array_equal(dec(source,True),dec(copied,True)))
if args.hevc50:
 source_rgb=dec(args.hevc50.resolve(),True)
 copied_rgb=dec(root/'copied-hevc50/video.mp4',True)
 check('all 50 HEVC source frames copied without any decoded pixel changes',len(source_rgb)==50*320*180*3 and np.array_equal(source_rgb,copied_rgb))
result={'checks':checks,'pass':all(x['pass_'] for x in checks),'audioQuality':'not_asserted','hardwareSync':'not_asserted'}
(root/'decoded-output-checks.json').write_text(json.dumps(result,indent=2));print(json.dumps(result,indent=2));raise SystemExit(0 if result['pass'] else 1)
