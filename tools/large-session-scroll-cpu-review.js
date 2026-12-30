// Install large-session-browser-review.js first. Development-browser CPU samples
// are diagnostic only, not native WebView or audio deadline qualification.
async page => {
  const client = await page.context().newCDPSession(page);
  const results = {};
  try {
    await client.send('Profiler.enable');
    await client.send('Profiler.setSamplingInterval', { interval: 500 });
    for (const axis of ['horizontal', 'vertical']) {
      await client.send('Profiler.start');
      await page.evaluate(async axis => {
        const store = window.__largeSessionReview.store;
        store.getState().setScroll(0, 0);
        await new Promise(resolve => requestAnimationFrame(resolve));
        for (let i = 0; i < 72; i++) {
          store.getState().setScroll(axis === 'horizontal' ? (i % 24) * 120 : 0, axis === 'vertical' ? (i % 24) * 100 : 0);
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
      }, axis);
      const { profile } = await client.send('Profiler.stop');
      const counts = new Map();
      for (const node of profile.nodes) {
        const f = node.callFrame, name = `${f.functionName || '(anonymous)'} ${f.url}:${f.lineNumber + 1}`;
        counts.set(name, (counts.get(name) || 0) + (node.hitCount || 0));
      }
      results[axis] = { samples: profile.samples?.length, top: [...counts].sort((a,b) => b[1] - a[1]).slice(0,30) };
    }
  } finally { await client.detach(); }
  return results;
}
