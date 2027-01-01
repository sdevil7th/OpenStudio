import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateInputDocs } from "./validate-input-docs.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const websiteRoot = path.resolve(appRoot, "../openstudio-website");
const manual = path.join(appRoot, "docs/USER_MANUAL.md");
const source = fs.readFileSync(manual, "utf8");
const withManual = value => validateInputDocs({ overrides: new Map([[manual, value]]) });

test("current app-only contracts pass without assuming a sibling checkout", () => {
  const report = validateInputDocs();
  assert.equal(report.pass, true, report.errors.join("\n"));
  assert.equal(report.website, "not_requested");
  assert.equal(report.facts["clip.joinSelectedMidi"].scope, "timeline");
});
test("current explicitly selected six website guides pass", { skip: !fs.existsSync(websiteRoot) }, () => {
  const report = validateInputDocs({ websiteRoot });
  assert.equal(report.pass, true, report.errors.join("\n"));
  assert.equal(report.checked.length, 8);
});
test("a stale Ctrl+R-only Record row fails even when other Record prose is correct", () => {
  const report = withManual(`${source}\n| Record / Finish Recording | \`Ctrl+R\` |\n`);
  assert.equal(report.pass, false);
  assert.ok(report.errors.some(error => error.includes("transport.record") && error.includes("lacks source primary R")));
});
test("Join and Crossfade rows track catalog keys rather than a prose snapshot", () => {
  for (const row of ["| Join Selected MIDI Clips | `Ctrl+G` |", "| Crossfade Selected Audio Clips | `Shift+Y` |"])
    assert.equal(withManual(`${source}\n${row}\n`).pass, false);
});
test("dedicated tables reject an extra stale alias even when the correct key is also listed", () => {
  const report = withManual(`${source}\n| Record / Finish Recording | \`R\`, \`Ctrl+R\`, \`Ctrl+Alt+R\` |\n`);
  assert.ok(report.errors.some(error => error.includes("undocumented source alias ctrl+alt+r")));
});
test("F1 cannot advertise the separate shortcut/profile window", () => {
  const report = withManual(`${source}\n| Keyboard, Mouse & Trackpad | \`F1\` |\n`);
  assert.ok(report.errors.some(error => error.includes("F1 incorrectly advertised")));
});
test("a changed catalog shortcut requires matching docs", () => {
  const file = path.join(appRoot, "frontend/src/store/actionRegistry.ts");
  const changed = fs.readFileSync(file, "utf8").replace(/(id: "clip.joinSelectedMidi"[^\n]*shortcut: )"Ctrl\+J"/, '$1"Ctrl+K"');
  const report = validateInputDocs({ overrides: new Map([[file, changed]]) });
  assert.equal(report.facts["clip.joinSelectedMidi"].key, "Ctrl+K");
  assert.ok(report.errors.some(error => error.includes("clip.joinSelectedMidi") && error.includes("Ctrl+K")));
});
test("an OpenStudio profile override cannot silently replace its documented primary", () => {
  const file = path.join(appRoot, "frontend/src/utils/shortcutProfiles.ts");
  const changed = fs.readFileSync(file, "utf8").replace('"file.importAudio": keys("Ctrl+I"),', '"transport.record": keys("Ctrl+R"), "file.importAudio": keys("Ctrl+I"),');
  const report = validateInputDocs({ overrides: new Map([[file, changed]]) });
  assert.ok(report.errors.some(error => error.includes("OpenStudio profile no longer inherits")));
});
// Exercise the actual website audit even when CI checks out only OpenStudio.
const coordinated = { commit: "9d99538bf0e789d3592ba425c0c1e1a375c70238", channel: "coordinated", version: "0.1.10" };
const released = { commit: "3f6910e9adfad45d4949405bd30cabf3f139c34b", channel: "release", version: "0.1.10" };
const development = { commit: "7b83509221da9b85193f17e67eca78f0cdbe021f", channel: "development" };
function auditFixture(references, header = "", extraBlock = "") {
  const guides = ["keyboard-shortcuts", "recording-and-editing", "midi-and-piano-roll", "mixing-and-routing", "rendering-and-export", "audio-setup"];
  const overrides = new Map([[path.join(websiteRoot, "src/features/daw-preview/TrackHeaderLite.tsx"), header]]);
  guides.forEach((guide, index) => {
    const reference = index < references.length ? references[index] : development;
    const blocks = [
      { text: "Record / Finish Recording | R, Ctrl+R, numpad *" },
      { text: "Join Selected MIDI Clips | Ctrl+J" },
      { text: "Crossfade Selected Audio Clips | Shift+X" },
      { text: "F1 opens Help Reference. Options opens Keyboard, Mouse & Trackpad." },
    ];
    overrides.set(path.join(websiteRoot, `src/features/docs/content/${guide}.ts`),
      `const example = { appReference: ${JSON.stringify(development)} };
       ${index === 5 ? extraBlock : ""}
       const doc: DocContent = ${JSON.stringify({ appReference: reference, blocks })};
       export default doc;`);
  });
  return validateInputDocs({ websiteRoot, overrides });
}

test("guides can independently record development, coordinated review and tagged release sources", () => {
  const report = auditFixture([development, coordinated, released]);
  assert.deepEqual(report.errors, []);
  assert.equal(report.checked.length, 8);
});

test("missing, malformed and mismatched references fail even with a valid example elsewhere", () => {
  const report = auditFixture([
    undefined,
    { ...development, commit: "bad" },
    { ...coordinated, channel: "release" },
    { ...coordinated, version: "0.1.11" },
    { ...released, version: undefined },
    { ...development, channel: "unreviewed" },
  ]);
  assert.equal(report.errors.length, 6);
  assert.ok(report.errors.every(error => error.includes("invalid appReference")));
});

test("shortcut claims in extracted guide blocks are still checked", () => {
  const report = auditFixture([], "", 'const block = { text: "Record / Finish Recording | Ctrl+R" };');
  assert.equal(report.errors.length, 1);
  assert.match(report.errors[0], /audio-setup\.ts: transport\.record shortcut claim/);
});

test("a stale preview arm tooltip fails independently of guide provenance", () => {
  const report = auditFixture([], 'export const Header = () => <button title="Record Arm (R)" />;');
  assert.equal(report.errors.length, 1);
  assert.match(report.errors[0], /stale Record Arm \(R\)/);
});
