// Build time only: bundle pure app serialization for the offline embedded JS engine.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(process.argv[2]);
const { rolldown } = await import(pathToFileURL(path.join(root, 'frontend/node_modules/rolldown/dist/index.mjs')).href);
const sources = {};
const validation = path.join(root, 'tools/support-midi-validation.mjs');
const bundle = await rolldown({
  input: 'support-entry', cwd: root, platform: 'neutral',
  // QuickJS has no Web APIs. Bind only the operations used by the project
  // validators in this bundle without changing the app or any global object.
  transform: {
    inject: {
      TextEncoder: [validation, 'UTF8Encoder'],
      structuredClone: [validation, 'cloneJSON'],
      'crypto.randomUUID': [validation, 'temporaryId'],
    },
  },
  plugins: [{ name: 'offline-only',
    resolveId(id) {
      if (id === 'support-entry') return '\0support-entry';
      if (id.startsWith('./frontend/') || id.startsWith('./tools/')) return path.resolve(root, id);
    },
    load(id) {
      if (id === '\0support-entry') return `
        import { parseValidatedProject } from './frontend/src/utils/projectValidation.ts';
        import { serializeMIDIClipsForBackend, getMIDIClipSourceLoopLength } from './frontend/src/utils/midiClipSerialization.ts';
        import { midiExportOptions } from './frontend/src/utils/midiExportOptions.ts';
        import { prepareMIDI } from './tools/support-midi-core.mjs';
        export function prepare(project, selection) {
          return JSON.stringify(prepareMIDI(project, JSON.parse(selection), { parseValidatedProject,
            serializeMIDIClipsForBackend, getMIDIClipSourceLoopLength, midiExportOptions }));
        }`;
      if (/[\\/]services[\\/]NativeBridge\.ts$/.test(id))
        return 'export const nativeBridge = { setTrackMIDIClips() { throw new Error("Native bridge unavailable offline"); } };';
      // Project validation shares voice metadata types with the editor. Its
      // live fingerprint service would pull the job store and React into
      // QuickJS, which has neither a desktop bridge nor a Node environment.
      if (/[\\/]services[\\/]voiceTextDigest\.ts$/.test(id))
        return 'export function voiceTextDigest() { throw new Error("Voice lookup unavailable offline"); }';
    },
    generateBundle() {
      for (const id of this.getModuleIds()) if (!id.startsWith('\0') && fs.existsSync(id))
        sources[path.relative(root, id).replaceAll('\\', '/')] = crypto.createHash('sha256').update(fs.readFileSync(id)).digest('hex');
    },
  }],
});
const result = await bundle.generate({ format: 'iife', name: 'SupportMIDI' });
await bundle.close();
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'support-midi.js'), result.output[0].code);
// Rolldown can discover modules in different orders on separate builders.
// Write the same path order in both native children of the universal bundle.
const orderedSources = Object.fromEntries(Object.keys(sources).sort().map(key => [key, sources[key]]));
fs.writeFileSync(path.join(output, 'support-midi-sources.json'), JSON.stringify(orderedSources, null, 2));
