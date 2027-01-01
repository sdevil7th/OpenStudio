// Inspection only. Never dispatch channel pressure, program or reserved
// controls into MIDI Learn, transport, automation or a hardware output.
export function inspectChannel(bytes:Uint8Array|null,filter:number){
  if(!bytes || bytes[0]<128 || bytes[0]>=240)return
  const [status,n,m]=bytes
  const type=status>>4,channel=(status&15)+1
  const short=type===12||type===13
  if(bytes.length!==(short?2:3)||n>127||(!short&&m>127))return
  const bend=n+(m<<7)-8192
  const value=type===10?'Note pressure '+n+' · '+m:
    type===11?'Reserved CC '+n+' · '+m:
    type===12?'Program · '+(n+1):
    type===13?'Channel pressure · '+n:
    type===14?'Pitch bend · '+(bend>0?'+':'')+bend:undefined
  if(value)return 'Ch '+channel+' · '+value+(filter&&channel!==filter?' · Filtered channel':' · Monitor only')
}
