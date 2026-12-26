import { mkdir, stat, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';

// Independent PCM files, not aliases. Generation happens before UI measurement.
export async function createUniqueMedia(root) {
  await mkdir(root, { recursive: true });
  const media = [];
  for (let source = 0; source < 1024; source++) {
    const sampleRate = source % 2 ? 44100 : 48000, channels = source % 4 ? 1 : 2;
    const frames = Math.floor(sampleRate * 2.75), bytes = frames * channels * 2;
    const file = path.join(root, `independent-${source}.wav`);
    media.push({ file, sampleRate, channels });
    // Only this generated fixture's exact sidecar; cold native peak generation
    // is comparable on every run. OS filesystem caches are not flushed.
    try { await unlink(file + '.ospeaks'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    try { if ((await stat(file)).size === bytes + 44) continue; } catch { /* new fixture */ }
    const data = Buffer.alloc(44 + bytes);
    data.write('RIFF'); data.writeUInt32LE(36 + bytes, 4); data.write('WAVEfmt ', 8);
    data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(channels, 22);
    data.writeUInt32LE(sampleRate, 24); data.writeUInt32LE(sampleRate * channels * 2, 28);
    data.writeUInt16LE(channels * 2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(bytes, 40);
    for (let frame = 0; frame < frames; frame++) for (let ch = 0; ch < channels; ch++) {
      const t = frame / sampleRate;
      data.writeInt16LE(Math.round(24000 * (.3 + .2 * Math.sin(t * (3 + source % 7)))
        * Math.sin(t * 2 * Math.PI * (120 + source * .5 + ch * 71))), 44 + (frame * channels + ch) * 2);
    }
    await writeFile(file, data);
  }
  return media;
}

// Runs in the actual packaged page. MIDI arrays are distinct per clip.
export function installSessionFixture({ mode, media }) {
  const qa = window.__packagedScroll, store = qa.store, template = store.getState().tracks[0];
  const start = performance.now();
  const tracks = Array.from({ length: 256 }, (_, i) => {
    const track = { ...template, id: `review-${i}`, name: `${mode} track ${i + 1}`, clips: [], midiClips: [] };
    if (mode === 'unique') track.clips = Array.from({ length: 128 }, (_, j) => {
      const source = media[(i * 17 + j) % media.length];
      return { id: `clip-${i}-${j}`, name: `Source ${(i * 17 + j) % media.length}`, filePath: source.file,
        sampleRate: source.sampleRate, startTime: j * 3, offset: .125, duration: 2.5, volumeDB: 0,
        fadeIn: .05, fadeOut: .05, color: '#4361ee' };
    });
    else {
      track.type = 'midi';
      track.midiClips = Array.from({ length: 16 }, (_, j) => ({
        id: `midi-${i}-${j}`, name: `Dense MIDI ${j + 1}`, startTime: j * 24, duration: 24, offset: 0,
        events: Array.from({ length: 128 }, (_, n) => [
          { type: 'noteOn', note: 36 + (n * 7 + i) % 60, channel: 1 + n % 4, velocity: 60 + n % 60, timestamp: n * .18 },
          { type: 'noteOff', note: 36 + (n * 7 + i) % 60, channel: 1 + n % 4, velocity: 0, timestamp: n * .18 + .15 },
        ]).flat(),
      }));
    }
    return track;
  });
  store.setState({ tracks, scrollX: 0, scrollY: 0 });
  qa.fixture = { mode, tracks: tracks.length, clips: mode === 'unique' ? 32768 : 4096,
    independentSources: mode === 'unique' ? media.length : 0,
    midiEvents: mode === 'midi' ? 1048576 : 0, constructionMs: performance.now() - start };
  return qa.fixture;
}
