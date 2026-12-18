import { writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function profileSessionTour(page, cdp, output) {
  await cdp.send('Performance.enable');
  const before = await cdp.send('Performance.getMetrics');
  await cdp.send('Profiler.start');
  const tour = await page.evaluate(async () => {
    const qa = window.__packagedScroll, samples = [], before = qa.requests.length;
    for (let i = 0; i < 32; i++) {
      const start = performance.now();
      qa.store.getState().setScroll((i % 4) * 7200, i * 800);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      samples.push(performance.now() - start);
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    await new Promise(resolve => setTimeout(resolve, 2300));
    samples.sort((a,b) => a-b);
    return { twoFramesMs: { p50:samples[16],p95:samples[30],max:samples.at(-1) },
      requests:qa.requests.length-before, distinctSources:new Set(qa.requests.map(r=>r.file)).size,
      maxActive:qa.maxActive, completed:qa.completed, active:qa.active,
      requestsWithData:qa.requests.filter(r=>r.length>0).length,
      shapes:window.Konva.stages.flatMap(s=>s.find('Shape')).length };
  });
  const { profile } = await cdp.send('Profiler.stop');
  await writeFile(path.join(output, 'tour.cpuprofile'), JSON.stringify(profile));
  const after = await cdp.send('Performance.getMetrics');
  tour.metrics = Object.fromEntries(after.metrics.filter(m=>['TaskDuration','ScriptDuration','LayoutDuration','JSHeapUsedSize'].includes(m.name))
    .map(m=>[m.name,{ before:before.metrics.find(b=>b.name===m.name)?.value,after:m.value }]));
  await writeFile(path.join(output, 'tour.json'), JSON.stringify(tour,null,2));
  return tour;
}
