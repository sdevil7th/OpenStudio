import {loadMixer} from '../host'
import {mixClicks} from '../metronome/clock'
import {prepareClick} from '../metronome/sounds'
import {countIn} from '../metronome/countIn'
import {currentOutput,resumeOutput} from '../live/output'
import {end,RATE} from '../session'
import {PageMixer} from '../stream/render'
import {patternFrames,type Pattern} from './pattern'
import type {ArrangementContext} from './arrange'
import {Player} from './player'

// A private, finite cue. Never run the editor transport, mic or external MIDI
// while the instrument dialog owns the take. Count-in and take share a clock.
export class Backing {
  private player=new Player()
  private context?:AudioContext
  private cancelled=false
  private check(){
    if(this.cancelled)throw new DOMException('Cancelled','AbortError')
  }
  close(){
    this.cancelled=true
    this.player.dispose()
    if(this.context&&this.context.state!=='closed') void this.context.close().catch(()=>{})
    this.context=undefined
  }
  async start(pattern:Pattern,session?:ArrangementContext){
    const context=this.context=new AudioContext({sampleRate:RATE,latencyHint:'interactive'})
    await resumeOutput(context)
    this.check()
    const frames=patternFrames(pattern)
    const buffer=context.createBuffer(2,frames,RATE)
    const l=buffer.getChannelData(0),r=buffer.getChannelData(1)
    const frame=session?.frame??0,doc=session?.state.doc
    const intro=doc&&countIn(doc,frame)
    if(intro&&intro.frames>RATE*30)throw Error('Shorten the project count-in to 30 seconds or less for a MIDI take.')
    if(session&&doc&&frame<end(doc)){
      const mixer=new PageMixer(await loadMixer(),session.state)
      const stop=Math.min(end(doc),frame+frames)
      for(let at=frame;at<stop;){
        this.check()
        const page=await mixer.page(at,stop)
        l.set(page.left,at-frame);r.set(page.right,at-frame)
        at+=page.left.length
        if(at<stop)await new Promise(resolve=>setTimeout(resolve,0))
      }
    }
    if(pattern.notes.length){
      const [left,right=left]=await this.player.renderChannels(pattern)
      this.check()
      for(let i=0;i<frames;i++){l[i]+=left[i];r[i]+=right[i]}
    }
    for(let i=0;i<frames;i++){l[i]*=.4;r[i]*=.4}
    if(doc?.click)mixClicks(prepareClick(doc.tempo,doc.metronome,doc.tempoMarkers,doc.meterMarkers),frame,frames,l,r)
    const source=context.createBufferSource()
    source.buffer=buffer
    source.connect(context.destination)
    let cue:AudioBufferSourceNode|undefined
    if(intro){
      cue=context.createBufferSource()
      const beats=context.createBuffer(1,intro.frames,RATE)
      mixClicks(intro.plan,0,intro.frames,beats.getChannelData(0))
      cue.buffer=beats
      cue.connect(context.destination)
    }
    this.check()
    if(context.state!=='running'||!currentOutput(context))throw Error('Choose the playback output again.')
    const time=context.currentTime+.12
    const at=time+(intro?.frames??0)/RATE
    cue?.start(time)
    source.start(at)
    const stamp=context.getOutputTimestamp?.()
    return stamp?.performanceTime && Number.isFinite(stamp.contextTime)
      ?stamp.performanceTime+1000*(at-stamp.contextTime!)
      :performance.now()+1000*(at-context.currentTime)
  }
}
