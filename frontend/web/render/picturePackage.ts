import {cooperate,readBytes} from '../longfiles/io'
import {FRAME_LIMIT,RATE} from '../session'
import {validSegments,validTrim,type PictureLink} from '../shell/pictureSync'
import {crc32,storedZip,waveHeader} from '../stream/containers'

const seconds=(frames:number)=>(frames/RATE).toFixed(6)

// PictureLink uses the same signed 48 kHz clock as the ruler. Keep both
// clocks in samples until projecting a seek for the desktop video decoder.
export function pictureCuts({at,length,trim}:Pick<PictureLink,'at'|'length'|'trim'>,frames:number){
  if(!Number.isSafeInteger(at)||Math.abs(at)>FRAME_LIMIT||!length||!Number.isSafeInteger(length)||
    !Number.isSafeInteger(frames)||frames<=0)
    throw Error('Wait for the video duration or relink the picture.')
  const source=trim??{from:0,to:length}
  if(!validTrim(source,length))throw Error('Check the source trim for this video.')
  const begin=Math.max(0,at)
  const duration=Math.min(frames-begin,source.to-source.from-(begin-at))
  if(duration<=0)throw Error('The picture and mix do not overlap. Adjust the picture start or source trim.')
  const first=source.from+(begin-at)
  return {
    version:1,rate:RATE,mixFrames:frames,pictureStart:at,sourceFrames:length,trim:source,
    audio:{from:begin,to:begin+duration},picture:{from:first,to:first+duration},
  }
}

function multipleCuts({at,length,segments,trim}:PictureLink,frames:number){
  if(!length||!segments||segments.length<2||trim||!validSegments(segments,length)||segments[0].at!==at||
     !Number.isSafeInteger(frames)||frames<=0)
    throw Error('Check the picture segments and video duration.')
  const rows=segments.map(({at,trim},index)=>{
    const start=Math.max(0,at)
    const end=Math.min(frames,at+(trim.to-trim.from))
    const row={segment:index+1,at,trim}
    if(end<=start)return {...row,audio:null,picture:null}
    const first=trim.from+(start-at)
    return {...row,audio:{from:start,to:end},picture:{from:first,to:first+(end-start)}}
  })
  if(!rows.some(row=>row.audio))throw Error('The picture segments and mix do not overlap.')
  return {version:2,rate:RATE,mixFrames:frames,sourceFrames:length,segments:rows}
}

export function pictureTimeline(link:PictureLink,frames:number){
  return link.segments?multipleCuts(link,frames):pictureCuts(link,frames)
}

function segmentGuide(cuts:ReturnType<typeof multipleCuts>){
  return [
    'OpenStudio · Picture handoff',
    '',
    'Import Mix.wav at project zero and supply the same local video separately.',
    'Mute the source audio. Keep the WAV intact and leave picture gaps black.',
    'Place each source section at the WAV position below. All times are in seconds.',
    ...cuts.segments.map(({segment,audio,picture})=>
      'Segment '+segment+' · '+(audio&&picture?
        'WAV '+seconds(audio.from)+' to '+seconds(audio.to)+' · Source '+seconds(picture.from)+' to '+seconds(picture.to):
        'Outside the mix. Skip this segment.')),
    'Timing.json uses 48000 samples per second with exclusive ends. Each at value places the original source in point before clipping to the mix.',
    'The video decoder may round to a displayed frame. Verify lip sync before delivery.',
    '',
  ].join('\n')
}

// All paths are fixed. Never interpolate a user-supplied filename, title or
// path into the guide. There are no executable files or auto-run actions.
export function pictureGuide(cuts:ReturnType<typeof pictureCuts>){
  const {audio,picture}=cuts
  return [
    'OpenStudio · Picture handoff',
    '',
    'Use the same local source video. This folder does not contain it.',
    'Import Mix.wav as stereo at project zero. It contains the entire audible mix.',
    'Mute the original movie audio. For the common section, place the following two cuts together.',
    'WAV        '+seconds(audio.from)+' to '+seconds(audio.to)+' seconds',
    'Picture    '+seconds(picture.from)+' to '+seconds(picture.to)+' seconds',
    'Timing.json uses 48000 samples per second with exclusive ends. Picture start is where the source in point falls on the project ruler.',
    'The video decoder may round to a displayed frame. Verify lip sync before delivery.',
    '',
    'Optional local FFmpeg review',
    'In an empty folder, place Mix.wav and a copy of your trusted source named Reference.video.',
    'Run this command there to create a lossless review of the overlap. It can require substantial disk space.',
    'ffmpeg -nostdin -n -ss '+seconds(picture.from)+' -i Reference.video -i Mix.wav -map 0:v:0 -map 1:a:0 '+
      '-vf trim=duration='+seconds(audio.to-audio.from)+' -af atrim=start_sample='+audio.from+':end_sample='+audio.to+
      ',asetpts=PTS-STARTPTS -map_metadata -1 -map_chapters -1 -fps_mode passthrough -c:v ffv1 -c:a pcm_s16le Review.mkv',
    '',
  ].join('\n')
}

export const codecGuide=[
  'OpenStudio · Desktop audio handoff',
  'Mix.wav starts at project zero. It is stereo 16-bit PCM at 48 kHz.',
  'Unpack into an empty folder. Use an installed FFmpeg with the named encoders.',
  'These commands never overwrite files. Check the results in your target player before delivery.',
  'ffmpeg -nostdin -n -i Mix.wav -map 0:a:0 -map_metadata -1 -c:a libmp3lame -q:a 2 Mix.mp3',
  'ffmpeg -nostdin -n -i Mix.wav -map 0:a:0 -map_metadata -1 -c:a libvorbis -q:a 6 Mix.ogg',
  '',
].join('\n')

export async function picturePackage(link:PictureLink|undefined,mix:Blob,signal:AbortSignal,progress:(n:number)=>void){
  const frames=(mix.size-44)/4
  const cuts=link&&pictureTimeline(link,frames)
  const header=waveHeader(2,frames,16,RATE)
  const actual=await readBytes(mix,0,header.length,signal)
  if(!header.every((v,i)=>v===actual[i]))throw Error('Expected a complete stereo 48 kHz PCM mix.')
  const zip=storedZip()
  const pause=cooperate(signal)
  const chunk=256*1024
  let crc=0
  for(let at=0;at<mix.size;at+=chunk){
    crc=crc32(await readBytes(mix,at,Math.min(chunk,mix.size-at),signal),crc)
    progress(Math.min(1,(at+chunk)/mix.size))
    await pause()
  }
  zip.append('Mix.wav',mix,crc)
  function text(name:string,value:string){
    const bytes=new TextEncoder().encode(value)
    zip.append(name,new Blob([bytes]),crc32(bytes))
  }
  if(cuts)text('Timing.json',JSON.stringify(cuts,null,2))
  text('Readme.txt',cuts?('segments' in cuts?segmentGuide(cuts):pictureGuide(cuts)):codecGuide)
  signal.throwIfAborted()
  return zip.finish()
}
