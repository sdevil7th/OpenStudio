// Private to the offline MIDI comparison bundle. All inputs are saved JSON.
export function cloneJSON(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

// The validator migrates legacy launcher and drum IDs in memory. These IDs
// are discarded before returning the comparison and never written to disk.
const prefix = 'offline-validation-' + Math.random().toString(36).slice(2) + '-';
let sequence = 0;
export function temporaryId() {
  return prefix + ++sequence;
}

// QuickJS has no TextEncoder. Keep byte limits identical to the browser for
// multilingual project metadata, including supplementary Unicode characters.
export class UTF8Encoder {
  encode(text) {
    const bytes = new Uint8Array(text.length * 3);
    let n = 0;
    for (const character of text) {
      let point = character.codePointAt(0);
      if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd;
      if (point < 0x80) {
        bytes[n++] = point;
        continue;
      }
      if (point < 0x800) {
        bytes[n++] = 0xc0 | (point >> 6);
      } else {
        if (point < 0x10000) {
          bytes[n++] = 0xe0 | (point >> 12);
        } else {
          bytes[n++] = 0xf0 | (point >> 18);
          bytes[n++] = 0x80 | ((point >> 12) & 63);
        }
        bytes[n++] = 0x80 | ((point >> 6) & 63);
      }
      bytes[n++] = 0x80 | (point & 63);
    }
    return bytes.subarray(0, n);
  }
}
