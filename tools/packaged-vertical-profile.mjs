import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

/** Separate diagnostic pass: trace/instrumentation overhead is excluded from
 * the ordinary scrolling measurements. The real DOM scroll owner stays active. */
export async function profilePackagedVertical(page, cdp, output) {
  await mkdir(output, { recursive: true });
  await cdp.send('Performance.enable');
  await page.evaluate(() => window.__packagedScroll.store.getState().setScroll(3400, 0));
  await page.waitForTimeout(500);
  const before = await cdp.send('Performance.getMetrics');
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,blink,cc,disabled-by-default-devtools.timeline.frame',
    transferMode: 'ReturnAsStream',
  });
  const drawing = await page.evaluate(async () => {
    const K = window.Konva, qa = window.__packagedScroll, samples = {};
    const originalScene = K.Layer.prototype.drawScene, originalHit = K.Layer.prototype.drawHit;
    let mode = '';
    const wrap = (original, kind) => function(...args) {
      const start = performance.now();
      try { return original.apply(this, args); }
      finally {
        const key = `${mode}:${kind}:${this.getStage()?.container().closest('.timeline-container') ? 'timeline' : 'other'}:${this.index}`;
        const entry = samples[key] ||= { calls: 0, ms: 0, maxMs: 0 };
        const duration = performance.now()-start;
        entry.calls++; entry.ms += duration; entry.maxMs = Math.max(entry.maxMs, duration);
      }
    };
    K.Layer.prototype.drawScene = wrap(originalScene, 'scene');
    K.Layer.prototype.drawHit = wrap(originalHit, 'hit');
    try {
      for (const [name, increment] of [['smooth',10],['rows',100]]) {
        mode = name;
        performance.mark(`vertical-${mode}-start`);
        for (let i=0;i<72;i++) {
          qa.store.getState().setScroll(3400, (i%36)*increment);
          await new Promise(resolve=>requestAnimationFrame(resolve));
        }
        performance.mark(`vertical-${mode}-end`);
      }
      await new Promise(resolve=>requestAnimationFrame(resolve));
      return { samples, layers: K.stages.flatMap(stage => stage.getLayers().map(layer=>({
        width:stage.width(),height:stage.height(),nodes:layer.find('Shape').length,pixelRatio:layer.getCanvas().getPixelRatio(),
        listening:layer.listening(),name:layer.name(),index:layer.index,
      }))) };
    } finally { K.Layer.prototype.drawScene=originalScene; K.Layer.prototype.drawHit=originalHit; }
  });
  const after = await cdp.send('Performance.getMetrics');
  const completed = new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
  await cdp.send('Tracing.end');
  const { stream } = await completed;
  let traceText = '';
  for (;;) {
    const part = await cdp.send('IO.read', { handle:stream });
    traceText += part.base64Encoded ? Buffer.from(part.data,'base64').toString('utf8') : part.data;
    if (part.eof) break;
  }
  await cdp.send('IO.close',{handle:stream});
  await writeFile(path.join(output,'vertical-trace.json'),traceText);
  const trace = JSON.parse(traceText), totals = {};
  for (const event of trace.traceEvents) {
    if (event.ph !== 'X' || !['Layout','UpdateLayoutTree','Paint','PrePaint','RasterTask','FunctionCall','FireAnimationFrame','HitTest','IntersectionObserverController::computeIntersections'].includes(event.name)) continue;
    const key = `${event.name}:${event.pid}:${event.tid}`;
    const entry = totals[key] ||= { calls:0, ms:0, maxMs:0 };
    entry.calls++; entry.ms += (event.dur||0)/1000; entry.maxMs=Math.max(entry.maxMs,(event.dur||0)/1000);
  }
  const metrics = {};
  for (const metric of after.metrics) {
    if (/Duration$|Count$|Nodes|JSHeapUsedSize/.test(metric.name))
      metrics[metric.name] = metric.value - (before.metrics.find(m=>m.name===metric.name)?.value || 0);
  }
  const result={drawing,metrics,totals,classification:'diagnostic_only: instrumented vertical rendering; audio device offline'};
  await writeFile(path.join(output,'vertical-profile.json'),JSON.stringify(result,null,2));
  return result;
}
