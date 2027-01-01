// Shared desktop and portable MIDI map of Studio model 14. Classic kits have their
// own editable trigger map and must keep their original twelve lanes.
export const isStudioKit = (starter?: string) => starter === 'Acoustic kit'

export const studioKitBanks: {name:string;pitches:number[]}[] = [
  {name:'Core',pitches:[36,38,42,46,41,45,49,51,37,44,50,53]},
  {name:'Shells',pitches:[35,40,39,43,47,48]},
  {name:'Cymbals',pitches:[22,26,52,55,57,59,54,56,58]},
  {name:'Hand drums',pitches:[60,61,62,63,64,65,66,67,68,78,79]},
  {name:'Percussion',pitches:[69,70,71,72,73,74,75,76,77,80,81]},
]
export const studioKitPitches = studioKitBanks.flatMap(bank=>bank.pitches)
export const studioKitNames: Record<number,string> = {
  36:'Kick',38:'Snare',42:'Closed',46:'Open',41:'Low tom',45:'Tom',
  49:'Crash',51:'Ride',37:'Stick',44:'Pedal',50:'High tom',53:'Bell',
  35:'Felt kick',40:'Tight snare',39:'Clap',43:'Floor tom',47:'Mid tom',48:'Rack tom',
  22:'Closed edge',26:'Open edge',52:'China',55:'Splash',57:'Crash 2',59:'Ride 2',
  54:'Tambourine',56:'Cowbell',58:'Vibraslap',
  60:'High bongo',61:'Low bongo',62:'Mute conga',63:'Open conga',64:'Low conga',
  65:'High timbale',66:'Low timbale',67:'High agogo',68:'Low agogo',78:'Mute cuica',79:'Open cuica',
  69:'Cabasa',70:'Maracas',71:'Short whistle',72:'Long whistle',73:'Short guiro',74:'Long guiro',
  75:'Claves',76:'High block',77:'Low block',80:'Mute triangle',81:'Open triangle',
}
