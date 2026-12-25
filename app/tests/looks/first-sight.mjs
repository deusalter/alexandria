// How long until something of a graph is there on a slow computer, the first time and the next: from the library to the Graph,
// with the processor six times slower. For look-on-github.mjs, from app/:   library full do=tests/looks/first-sight.mjs
export default async ({ page, shot }) => {
  const slow = await page.context().newCDPSession(page);
  const go = (to, graph) => page.evaluate(async ([to, graph]) => { if (graph) (await import('/ui/js/store.js')).store.set('graph.' + document.documentElement.dataset.theme, graph); (await import('/ui/js/router.js')).go(to); }, [to, graph]);
  const times = () => page.evaluate(() => new Promise(done => {
    const from = performance.now(), out = {};
    const see = () => {
      const host = document.getElementById('graph-host'), pic = host?.querySelector('.gv-pic');
      if (!out.first && host?.classList.contains('on') && (host.querySelector('.gv-sketch') || (pic && pic.complete && pic.naturalWidth))) out.first = Math.round(performance.now() - from) + (pic ? ' picture' : ' pencil');
      if (host?.dataset.state === 'ready' && host.classList.contains('on')) { out.graph = Math.round(performance.now() - from); return done(out); }
      if (performance.now() - from > 90000) return done(out);
      requestAnimationFrame(see);
    };
    see();
    window.__seen = out;
  }));
  for (const graph of ['cloisonne', 'celestial', 'murmuration', 'pixelfield', 'planet'])
    for (const turn of ['first', 'next']) {
      await slow.send('Emulation.setCPUThrottlingRate', { rate: 6 });
      const t = times(); await go('#graph', graph);
      await page.waitForFunction(() => window.__seen?.first, null, { timeout: 60000 }).catch(() => {});
      await shot(`${graph}-${turn}`);
      console.log(graph, turn, JSON.stringify(await t));
      await slow.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await page.waitForTimeout(turn === 'first' ? 9000 : 200);
      await go('#library'); await page.waitForTimeout(300);
      await page.reload(); await page.waitForFunction(() => document.querySelector('#main .page, #main > *'));
    }
};
