// Run after large-session-browser-review.js in the same isolated CLI session.
async page => {
  return await page.evaluate(async () => {
    const qa = window.__largeSessionReview, store = qa.store;
    store.setState({ tracks: store.getState().tracks.map(t => ({ ...t, spectralView: true })), scrollX: 0, scrollY: 0 });
    await new Promise(resolve => setTimeout(resolve, 1500));
    const samples = [];
    for (let i = 1; i <= 12; i++) {
      const before = performance.now();
      store.getState().setScroll(i * 120, 0);
      await new Promise(resolve => requestAnimationFrame(resolve));
      samples.push(performance.now() - before);
    }
    samples.sort((a,b) => a-b);
    const stage = window.Konva.stages.find(s => s.container().closest('.timeline-container'));
    return { nextFrameMs: { p50: samples[6], p95: samples[11] }, shapes: stage.find('Shape').length,
      spectralShapes: stage.find('.clip-spectral-preview').length,
      timing: 'diagnostic_only', nativeWebViewAndHardware: 'not_asserted' };
  });
}
