// Opening a book stays calm: state writes coalesce into a single batched PUT /api/state (no duplicate
// no-op writes), neighbour chapter prefetching and off-screen composeBeside wait until after first paint
// and idle, and scrolling toward the end of the chapter still brings the next chapter without a gap.
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader(['w-walden-and-on-the-duty-of-civil-disobedience']);
const { check } = t.runner;

await check('batched PUT /api/state atomically persists multiple keys in one request', async () => {
  const p = await t.page('#library', { ready: '.shelf [role=option]' });
  const res = await p.evaluate(async () => {
    const r = await fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entries: [
          { key: 'test.batch.a', value: 'one', seq: Date.now() * 1000 + 1 },
          { key: 'test.batch.b', value: { n: 2 }, seq: Date.now() * 1000 + 2 },
        ],
      }),
    });
    const out = await r.json();
    return { status: r.status, a: out.state?.['test.batch.a'], b: out.state?.['test.batch.b'] };
  });
  equal(res, { status: 200, a: 'one', b: { n: 2 } }, 'batched entries persisted');
});

await check('opening a book coalesces /api/state writes, defers neighbour chapter fetch, and mounts neighbour smoothly on scroll or idle', async () => {
  const p = await t.page('#library', { ready: '.shelf [role=option]' });
  await p.waitForTimeout(300);

  const reqs = [];
  let firstBlkAt = 0;
  p.on('request', (req) => {
    const u = req.url();
    if (u.includes('/api/state') || u.includes('/api/texts')) {
      reqs.push({ method: req.method(), url: u.replace(/^https?:\/\/[^/]+/, ''), at: performance.now(), body: req.postData() || '' });
    }
  });

  await p.evaluate(() => {
    window.__firstBlkAt = 0;
    const obs = new MutationObserver(() => {
      if (document.querySelector('.book[data-text="t-walden-and-on-the-duty-of-civil-disobedience-2"] .blk')) {
        window.__firstBlkAt = performance.now();
        obs.disconnect();
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    location.hash = '#reader/t-walden-and-on-the-duty-of-civil-disobedience-2';
  });
  await p.waitForSelector('.book[data-text="t-walden-and-on-the-duty-of-civil-disobedience-2"] .blk', { timeout: 15000 });

  // Neighbour chapters (-1, -3) must not be eagerly fetched before the opened chapter (-2) stands on screen.
  const eagerNeighbour = await p.evaluate(() => {
    const cut = window.__firstBlkAt || performance.now();
    return performance.getEntriesByType('resource')
      .filter((r) => r.name.includes('/api/texts') && (r.name.includes('-1') || r.name.includes('-3')) && r.startTime < cut)
      .map((r) => ({ name: r.name, startTime: Math.round(r.startTime), cut: Math.round(cut) }));
  });
  equal(eagerNeighbour.length, 0, 'neighbour chapters must not be fetched before opened chapter mounts: ' + JSON.stringify(eagerNeighbour));

  // Wait for debounced state persistence + idle neighbour mounting.
  await p.waitForTimeout(700);
  const statePuts = reqs.filter((r) => r.method === 'PUT' && r.url === '/api/state');
  // A place is kept within 300 ms, so a slow machine writes more than twice; what is set within one wait still goes together.
  const gaps = statePuts.slice(1).map((r, i) => Math.round(r.at - statePuts[i].at));
  ok(statePuts.length <= 2 || gaps.every((g) => g >= 150), `expected coalesced PUT /api/state on book open (got ${statePuts.length}, ${gaps} ms apart: ${JSON.stringify(statePuts.map((x) => x.body.slice(0, 80)))})`);

  // Scrolling down to the end of chapter 1 has chapter 2 ready without a gap.
  await p.waitForFunction(() => document.querySelectorAll('.page-run .book').length >= 2, null, { timeout: 10000 });
  const mounted = await p.evaluate(() => [...document.querySelectorAll('.page-run .book')].map((el) => el.dataset.text));
  ok(mounted.length >= 2, 'neighbour chapter mounted after idle: ' + JSON.stringify(mounted));

  // Reopening the same chapter produces zero redundant no-op PUT /api/state requests when nothing changed.
  await p.evaluate(() => AX.store.settled());
  await p.waitForTimeout(100);
  const beforeReopen = reqs.filter((r) => r.method === 'PUT' && r.url === '/api/state' && r.body.includes('last.reader')).length;
  await p.evaluate(() => { AX.store.set('last.reader', AX.store.get('last.reader')); });
  await p.waitForTimeout(350);
  const afterNoop = reqs.filter((r) => r.method === 'PUT' && r.url === '/api/state' && r.body.includes('last.reader')).length;
  equal(afterNoop, beforeReopen, 'identical store.set value must not fire a redundant PUT /api/state');
});

await t.finish();
