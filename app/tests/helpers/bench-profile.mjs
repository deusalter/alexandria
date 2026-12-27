export function hot(p) {
  const names = new Map(), parents = new Map(), counts = new Map();
  for (const { id, callFrame: c, children } of p.nodes) {
    names.set(id,(c.functionName || '?')+' '+c.url.split('/').pop()+':'+(c.lineNumber+1));
    for (const child of children || []) parents.set(child,id);
  }
  for (const i of p.samples) {
    const name = names.get(i) + ' < ' + names.get(parents.get(i));
    counts.set(name, (counts.get(name)||0)+1);
  }
  console.log(p.samples.length, 'samples', [...counts].sort((a,b)=>b[1]-a[1]).slice(0,15));
}
export async function profile(page, fn) {
  const c = await page.context().newCDPSession(page);
  await c.send('Profiler.enable');
  await c.send('Profiler.start');
  await c.send('Tracing.start', { categories: 'devtools.timeline,gpu,blink,cc' });
  const times = new Map();
  c.on('Tracing.dataCollected', ({value}) => {
    for (const { name, dur } of value) if (dur > 5000) {
      const t = times.get(name) || [0,0,0]; t[0]++; t[1] += Math.round(dur/1000); t[2] = Math.max(t[2], Math.round(dur/1000)); times.set(name,t);
    }
  });
  try { return await fn(); } finally {
    const done = new Promise(r=>c.once('Tracing.tracingComplete',r));
    await c.send('Tracing.end');
    hot((await c.send('Profiler.stop')).profile);
    await done;
    console.log('count total max ms', [...times].sort((a,b)=>b[1][2]-a[1][2]).slice(0,30));
    await c.detach();
  }
}
