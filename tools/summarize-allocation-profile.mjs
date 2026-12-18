import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { TraceMap, originalPositionFor } = require('@jridgewell/trace-mapping');
const filename = process.argv[2];
if (!filename) throw new Error('Expected an allocation .heapprofile path');
const profile = JSON.parse(await readFile(filename, 'utf8'));
const totals = new Map(), callers = new Map(), stacks = new Map(), maps = new Map(), nodes = new Map();
async function visit(node, applicationCaller = '(runtime)', parents = []) {
  const frame = node.callFrame, file = frame.url.split('/').at(-1);
  let label = `${frame.functionName || '(anonymous)'} ${file}:${frame.lineNumber + 1}`;
  if (file?.endsWith('.js')) {
    if (!maps.has(file)) {
      try { maps.set(file, new TraceMap(JSON.parse(await readFile(path.join('frontend/debug-symbols/assets', file + '.map'), 'utf8')))); }
      catch { maps.set(file, null); }
    }
    if (maps.get(file)) {
      const original = originalPositionFor(maps.get(file), { line: frame.lineNumber + 1, column: frame.columnNumber });
      if (original.source) label = `${original.name || frame.functionName} ${original.source}:${original.line}`;
    }
  }
  if (label.includes('/src/')) applicationCaller = label;
  const stack = [...parents.slice(-7), label];
  nodes.set(node.id, { label, applicationCaller, stack });
  for (const child of node.children) await visit(child, applicationCaller, stack);
}
await visit(profile.head);
// Count samples, including freed objects when capture enabled them. selfSize is
// retained data only and must not be reported as total allocation traffic.
for (const sample of profile.samples) {
  const { label, applicationCaller, stack = [] } = nodes.get(sample.nodeId) ?? { label: `node ${sample.nodeId}`, applicationCaller: '(unknown)' };
  totals.set(label, (totals.get(label) ?? 0) + sample.size);
  callers.set(applicationCaller, (callers.get(applicationCaller) ?? 0) + sample.size);
  const trace = stack.join(' -> ');
  stacks.set(trace, (stacks.get(trace) ?? 0) + sample.size);
}
const result = { sampledBytes: profile.samples.reduce((sum, sample) => sum + sample.size, 0),
  classification: 'diagnostic_only: sampled allocation traffic, not retained heap',
  hotspots: [...totals].sort((a,b) => b[1] - a[1]).map(([source, bytes]) => ({ source, bytes })),
  // Attribute built-ins (Map, entries, set) to their nearest application frame.
  applicationCallers: [...callers].sort((a,b) => b[1] - a[1]).map(([source, bytes]) => ({ source, bytes })),
  stacks: [...stacks].sort((a,b) => b[1] - a[1]).slice(0, 100).map(([stack, bytes]) => ({ stack, bytes })) };
await writeFile(filename.replace(/\.heapprofile$/, '.allocations.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...result, stacks: undefined, hotspots: result.hotspots.slice(0, 18), applicationCallers: result.applicationCallers.slice(0, 18) }, null, 2));
