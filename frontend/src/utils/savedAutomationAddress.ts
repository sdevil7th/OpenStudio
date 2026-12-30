// Shared by desktop recall and the portable template warning. Keep this
// parser independent of host state, plug-in discovery and metadata.
export function savedAutomationAddress(param: string) {
  const match = /^((builtin|plugin)_(input|track|instrument)_\d+_|(builtin|plugin)_(master|monitor)_[^:]+:)(.+)$/.exec(param);
  return match ? { prefix: match[1], kind: match[2] ?? match[4], chain: match[3] ?? match[5], suffix: match[6] } : undefined;
}
