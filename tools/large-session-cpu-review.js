// Sample the synchronous store notification path in the browser fixture.
async (page) => {
  const client = await page.context().newCDPSession(page);
  await client.send('Profiler.enable');
  await client.send('Profiler.setSamplingInterval', { interval: 500 });
  await client.send('Profiler.start');
  await page.evaluate(() => {
    const { store } = window.__largeSessionReview;
    for (let i = 0; i < 60; i++) store.getState().setCurrentTime(i / 60);
  });
  const { profile } = await client.send('Profiler.stop');
  await client.detach();
  const counts = new Map();
  for (const node of profile.nodes) {
    const f = node.callFrame, name = `${f.functionName || '(anonymous)'} ${f.url}:${f.lineNumber + 1}`;
    counts.set(name, (counts.get(name) || 0) + (node.hitCount || 0));
  }
  return [...counts].sort((a,b) => b[1] - a[1]).slice(0, 20);
}
