// The WebKit runner has no browser-provided fake microphone. Run this in
// the page before arming. Keep real track lifetimes, capture worklets and
// recording clocks, with a private sink even when the test enables monitoring.
export function installSyntheticMicrophone() {
  const tracks=new WeakSet<MediaStream>()
  // Keep the patched object reachable if WebKit collects DOM wrappers.
  const devices=navigator.mediaDevices
  Object.defineProperty(navigator,'mediaDevices',{value:devices})
  devices.getUserMedia=async()=>{
    const ctx=new AudioContext({sampleRate:48000})
    const {stream}=ctx.createMediaStreamDestination()
    tracks.add(stream)
    const [track]=stream.getAudioTracks()
    const stop=track.stop.bind(track)
    track.stop=()=>{
      stop()
      if(ctx.state!=='closed')void ctx.close()
    }
    return stream
  }
  AudioContext.prototype.createMediaStreamSource=function(stream){
    if(!tracks.has(stream))throw Error('Unexpected microphone source')
    const source=this.createConstantSource()
    source.offset.value=.125
    source.start()
    return source as unknown as MediaStreamAudioSourceNode
  }
  const Native=window.AudioWorkletNode
  window.AudioWorkletNode=class extends Native {
    constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions) {
      super(ctx,name,options)
      if(name!=='studio-mixer')return
      if(!(ctx instanceof AudioContext))throw Error('Unexpected capture clock')
      const sink=ctx.createMediaStreamDestination()
      Object.defineProperty(this,'connect',{value:()=>super.connect(sink)})
    }
  }
}
