import type { DAWState, MIDIClip, MIDIEvent } from "../store/useDAWStore";
import { serializeMIDIClipsForBackend } from "./midiClipSerialization";
import { parseMIDINotePairs } from "./midiNotes";
import { musicalWarpClock } from "./audioWarp";
export interface ScoreNote { pitch: number; startBeat: number; lengthBeats: number; channel: number; velocity: number; }
export interface ScorePart { name: string; notes: ScoreNote[]; }
export interface ScoreDocument { title: string; parts: ScorePart[]; tempos: Array<{ beat: number; tempo: number }>; numerator: number; denominator: number; issues: string[]; }
const finite = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
export function parseScoreDocument(raw: unknown): ScoreDocument {
  if (!raw || typeof raw !== "object") throw new Error("Invalid score result."); const r = raw as Record<string, unknown>;
  if (typeof r.title !== "string" || r.title.length > 256 || !finite(r.numerator, 1, 32) || !Number.isInteger(r.numerator) || !finite(r.denominator, 1, 64) || ![1,2,4,8,16,32,64].includes(r.denominator) || !Array.isArray(r.parts) || !r.parts.length || r.parts.length > 32 || !Array.isArray(r.tempos) || r.tempos.length > 2048 || !Array.isArray(r.issues) || r.issues.length > 2048) throw new Error("Unsupported score bounds.");
  let total = 0;
  const parts = r.parts.map((v): ScorePart => {
    if (!v || typeof v !== "object") throw new Error("Invalid part."); const p = v as Record<string, unknown>;
    if (typeof p.name !== "string" || !p.name || p.name.length > 200 || !Array.isArray(p.notes)) throw new Error("Invalid score part.");
    return { name: p.name, notes: p.notes.map((v): ScoreNote => {
      const n = v as Record<string, unknown>;
      if (!n || ++total > 8192 || !finite(n.pitch, 0, 127) || !Number.isInteger(n.pitch) || !finite(n.startBeat, 0, 65536) || !finite(n.lengthBeats, 1e-6, 65536) || n.startBeat + n.lengthBeats > 65536 || !finite(n.channel, 1, 16) || !Number.isInteger(n.channel) || !finite(n.velocity, 1, 127)) throw new Error("Invalid score note.");
      return { pitch: n.pitch, startBeat: n.startBeat, lengthBeats: n.lengthBeats, channel: n.channel, velocity: n.velocity };
    }).sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch) };
  });
  if (!total) throw new Error("The score has no pitched notes.");
  const tempos = r.tempos.map(t => { if (!t || !finite(t.beat, 0, 65536) || !finite(t.tempo, 20, 999)) throw new Error("Invalid score tempo."); return { beat: t.beat as number, tempo: t.tempo as number }; }).sort((a, b) => a.beat - b.beat);
  if (tempos.some((t, i) => i > 0 && t.beat === tempos[i - 1].beat)) throw new Error("Duplicate score tempo positions.");
  if (r.issues.some(i => typeof i !== "string" || i.length > 4000)) throw new Error("Invalid score report.");
  return { title: r.title, parts, tempos, numerator: r.numerator, denominator: Number(r.denominator), issues: r.issues as string[] };
}
export function scoreClock(score: ScoreDocument) {
  const tempos = score.tempos.length && score.tempos[0].beat === 0 ? score.tempos : [{ beat: 0, tempo: 120 }, ...score.tempos];
  const toSeconds = (beat: number) => {
    let time = 0, priorBeat = 0, bpm = 120;
    for (const t of tempos) { if (t.beat > beat) break; time += (t.beat - priorBeat) * 60 / bpm; priorBeat = t.beat; bpm = t.tempo; }
    return time + (beat - priorBeat) * 60 / bpm;
  };
  return { toSeconds, tempo: tempos[0].tempo, markers: tempos.slice(1).map(t => ({ id: crypto.randomUUID(), time: toSeconds(t.beat), tempo: t.tempo })), timeSignature: { numerator: score.numerator, denominator: score.denominator } };
}
export function scoreMIDI(score: ScoreDocument): Array<{ name: string; clip: MIDIClip }> {
  const clock = scoreClock(score);
  return score.parts.filter(p => p.notes.length).map(p => {
    const events: MIDIEvent[] = p.notes.flatMap(n => { const notePairId = crypto.randomUUID(); return [
      { type: "noteOn", timestamp: clock.toSeconds(n.startBeat), note: n.pitch, velocity: n.velocity, channel: n.channel, notePairId } as MIDIEvent,
      { type: "noteOff", timestamp: clock.toSeconds(n.startBeat + n.lengthBeats), note: n.pitch, velocity: 0, channel: n.channel, notePairId } as MIDIEvent ]; });
    events.sort((a, b) => a.timestamp - b.timestamp || (a.type === "noteOff" ? -1 : 1));
    const duration = Math.max(.01, ...events.map(e => e.timestamp));
    return { name: p.name, clip: { id: crypto.randomUUID(), name: score.title, color: "#6688bb", startTime: 0, duration, events, ccEvents: [], offset: 0, sourceStart: 0, sourceLength: duration, loopEnabled: false, loopOffset: 0, loopLength: duration } };
  });
}
export function selectedScore(state: DAWState, ids: string[]): ScoreDocument {
  if (!ids.length || ids.length > 32) throw new Error("Choose 1–32 MIDI/instrument tracks.");
  const clock = musicalWarpClock(state.transport.tempo, state.tempoMarkers), parts: ScorePart[] = [];
  for (const id of ids) {
    const t = state.tracks.find(t => t.id === id); if (!t || !["midi", "instrument"].includes(t.type)) throw new Error("Choose MIDI/instrument tracks.");
    const notes: ScoreNote[] = [];
    if (!t.muted) for (const clip of serializeMIDIClipsForBackend(t.midiClips, t.midiEffects)) for (const pair of parseMIDINotePairs(clip.events as MIDIEvent[], clip.id)) {
      const startBeat = clock.toBeats(clip.startTime + pair.startTime), endBeat = clock.toBeats(clip.startTime + pair.startTime + pair.duration);
      notes.push({ pitch: pair.noteNumber, startBeat, lengthBeats: endBeat - startBeat, channel: pair.channel || 1, velocity: pair.velocity });
    }
    if (notes.length) parts.push({ name: t.name, notes });
  }
  const score = { title: state.projectName || "OpenStudio score", parts, numerator: state.timeSignature.numerator, denominator: state.timeSignature.denominator,
    tempos: [{ beat: 0, tempo: state.transport.tempo }, ...state.tempoMarkers.filter(t => t.time > 0).map(t => ({ beat: clock.toBeats(t.time), tempo: t.tempo }))],
    issues: ["Concert pitch; timings round to 1/960 quarter note. Muted notes/tracks are excluded; visible trims, loops and enabled MIDI effects are baked. Controllers, expression, lyrics, plugin/Articulation Maps and engraving are omitted. Baked keyswitch notes remain pitched notes: review or remove them before export. Each part uses its first note's MIDI channel."] };
  return parseScoreDocument(score);
}
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
export function exportMusicXML(score: ScoreDocument): string {
  const s = parseScoreDocument(score), divisions = 960, bar = s.numerator * 4 / s.denominator, barTicks = Math.round(bar * divisions);
  const end = Math.max(...s.parts.flatMap(p => p.notes.map(n => n.startBeat + n.lengthBeats))), measures = Math.max(1, Math.ceil(end / bar - 1e-10));
  if (!Number.isFinite(measures) || measures > 256) throw new Error("Score export supports at most 256 measures.");
  const list = s.parts.map((p, i) => '<score-part id="P' + (i + 1) + '"><part-name>' + escape(p.name) + '</part-name><score-instrument id="I' + (i + 1) + '"><instrument-name>' + escape(p.name) + '</instrument-name></score-instrument><midi-instrument id="I' + (i + 1) + '"><midi-channel>' + (p.notes[0]?.channel || 1) + '</midi-channel></midi-instrument></score-part>').join("");
  const rest = (ticks: number, voice: number) => ticks > 0 ? '<note><rest/><duration>' + ticks + '</duration><voice>' + voice + '</voice></note>' : "";
  const parts = s.parts.map((p, index) => {
    const ends: number[] = [], notes = [...p.notes].sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch).map(n => {
      const start = Math.round(n.startBeat * divisions), end = Math.max(start + 1, Math.round((n.startBeat + n.lengthBeats) * divisions));
      let voice = ends.findIndex(end => end <= start); if (voice < 0) { voice = ends.length; ends.push(0); } if (voice >= 16) throw new Error("A part exceeds 16 simultaneous score voices."); ends[voice] = end;
      return { ...n, start, end, voice: voice + 1 };
    });
    const low = notes.length && notes.reduce((sum, n) => sum + n.pitch, 0) / notes.length < 60;
    let body = "";
    for (let m = 0; m < measures; m++) {
      const at = m * barTicks; body += '<measure number="' + (m + 1) + '">';
      if (m === 0) body += '<attributes><divisions>960</divisions><time><beats>' + s.numerator + '</beats><beat-type>' + s.denominator + '</beat-type></time><clef><sign>' + (low ? 'F' : 'G') + '</sign><line>' + (low ? 4 : 2) + '</line></clef></attributes>';
      if (index === 0) for (const t of s.tempos) { const tick = Math.round(t.beat * divisions); if (tick >= at && tick < at + barTicks) body += '<direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>' + t.tempo + '</per-minute></metronome></direction-type><offset>' + (tick - at) + '</offset><sound tempo="' + t.tempo + '"/></direction>'; }
      for (let voice = 1; voice <= Math.max(1, ends.length); voice++) {
        if (voice > 1) body += '<backup><duration>' + barTicks + '</duration></backup>';
        let cursor = at;
        for (const n of notes.filter(n => n.voice === voice && n.start < at + barTicks && n.end > at)) {
          const start = Math.max(at, n.start), stop = Math.min(at + barTicks, n.end); body += rest(start - cursor, voice);
          const names = ["C","C","D","D","E","F","F","G","G","A","A","B"], pc = n.pitch % 12, sharp = [1,3,6,8,10].includes(pc);
          const tieStop = n.start < at, tieStart = n.end > at + barTicks;
          body += '<note><pitch><step>' + names[pc] + '</step>' + (sharp ? '<alter>1</alter>' : '') + '<octave>' + (Math.floor(n.pitch / 12) - 1) + '</octave></pitch><duration>' + (stop - start) + '</duration>'
            + (tieStop ? '<tie type="stop"/>' : '') + (tieStart ? '<tie type="start"/>' : '') + '<voice>' + voice + '</voice>'
            + (tieStop || tieStart ? '<notations>' + (tieStop ? '<tied type="stop"/>' : '') + (tieStart ? '<tied type="start"/>' : '') + '</notations>' : '') + '</note>';
          cursor = stop;
        }
        body += rest(at + barTicks - cursor, voice);
      }
      body += '</measure>';
    }
    return '<part id="P' + (index + 1) + '">' + body + '</part>';
  }).join("");
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>' + escape(s.title) + '</work-title></work><movement-title>' + escape(s.title) + '</movement-title><part-list>' + list + '</part-list>' + parts + '</score-partwise>\n';
  if (new TextEncoder().encode(xml).length > 2 * 1024 * 1024) throw new Error("Score export exceeds 2 MiB."); return xml;
}
