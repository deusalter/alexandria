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
  for (const [graph, rate] of [['planet', 4], ['celestial', 4], ['planet', 1]])
    for (const turn of ['first', 'next']) {
      if (rate > 1 && graph === 'cloisonne' && turn === 'first') await page.evaluate(() => 0);
      await slow.send('Emulation.setCPUThrottlingRate', { rate });
      const t = times(); await go('#graph', graph);
      await page.waitForFunction(() => window.__seen?.first, null, { timeout: 60000 }).catch(() => {});
      await slow.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await shot(`${graph}-${rate}-${turn}`);
      console.log('STATE', await page.evaluate(() => document.getElementById('graph-host').dataset.state + ' ' + document.querySelectorAll('.gv-sketch').length));
      await shot(`${graph}-${rate}-${turn}-b`);
      await page.evaluate(() => { const s = document.querySelector('.gv-sketch'); if (s) s.style.transform = 'translateX(1px)'; });
      await shot(`${graph}-${rate}-${turn}-c`);
      console.log('SIGHT', graph, rate + 'x', turn, JSON.stringify(await t));
      if (turn === 'first') await page.waitForTimeout(6000);
      await go('#library'); await page.waitForTimeout(300);
      await page.reload({ timeout: 90000 }); await page.waitForFunction(() => document.querySelector('#main .page, #main > *'));
      await page.waitForTimeout(1500);
    }
};
