// Reading place durability:
// 1. A page turn reaches disk within ~300 ms even while unrelated state writes keep arriving, surviving a server stop at 350 ms.
// 2. A large value written beside a reading place does not block it or break keepalive on close.
// 3. A refused sibling entry (400 or 413) leaves the reading place intact on disk.
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';

const runner = createRunner();
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

let srv = null;
let browser = null;

async function readDiskState(dir) {
  const raw = await fs.readFile(path.join(dir, 'state.json'), 'utf8');
  return JSON.parse(raw);
}

try {
  const launching = launchBrowser();
  srv = await startRealServer({ name: 'ui-store-place-durability' });

  const body = Array.from({ length: 80 }, (_, i) =>
    `Paragraph ${i + 1} records the slow change of the coastal light across the breakwater and the steady soundings taken from the outer lantern pier as the evening tide turned.`);
  const imported = await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'Harbour Soundings',
    author: 'Clara Fenwick',
    chapters: [{ title: 'Chapter I. Low Water', body }],
  }));
  const workId = imported.work.id;
  const { texts } = await (await fetch(`${srv.baseUrl}/api/works/${workId}/texts?include=blocks`, { headers: srv.headers })).json();
  const textId = texts[0].id;
  const blockIds = texts[0].blocks.map((b) => b.id);

  browser = await launching;

  await runner.check('reading place is on disk within 350 ms of a page turn even under unrelated writes', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`.book[data-text="${textId}"] .blk`, { timeout: 15000 });
    await page.evaluate(() => { AX.state.page.flow.setType({ turned: true }); });
    await page.waitForTimeout(350);
    await page.evaluate(() => AX.store.settled());

    const beforePlace = await page.evaluate((w) => AX.store.get(`place.${w}`), workId);
    // Start a steady stream of unrelated writes every 40 ms so a naive debounce would push the place flush back indefinitely.
    await page.evaluate(() => {
      let n = 0;
      window.__noiseTimer = setInterval(() => {
        AX.store.set(`test.noise.${n % 4}`, { n: ++n });
      }, 40);
    });

    // Turn two pages, then stop the server 350 ms later.
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(30);
    await page.keyboard.press('ArrowRight');
    const turnedPlace = await page.evaluate((w) => AX.store.get(`place.${w}`), workId);
    must(turnedPlace && turnedPlace.block && turnedPlace.block !== beforePlace?.block,
      `expected page turn to advance block (before=${JSON.stringify(beforePlace)}, after=${JSON.stringify(turnedPlace)})`);

    await page.waitForTimeout(350);
    await page.evaluate(() => clearInterval(window.__noiseTimer));
    const archiveDir = srv.archiveDir;
    await srv.stop(false);
    srv = null;

    let disk;
    try {
      disk = await readDiskState(archiveDir);
    } finally {
      await ctx.close();
      srv = await startRealServer({ name: 'ui-store-place-durability-restart', archiveDir });
    }
    const saved = disk[`place.${workId}`];
    must(saved && saved.block === turnedPlace.block && saved.textId === textId,
      `expected place.${workId} on disk within 350 ms (expected ${JSON.stringify(turnedPlace)}, got ${JSON.stringify(saved)})`);

    // Verify the restarted server serves the saved place back.
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx2, srv);
    const p2 = await ctx2.newPage();
    await p2.goto(`${srv.baseUrl}/ui/index.html#library`, { waitUntil: 'domcontentloaded' });
    await p2.waitForSelector('.shelf [role=option]', { timeout: 15000 });
    const restored = await p2.evaluate((w) => AX.store.get(`place.${w}`), workId);
    must(restored && restored.block === turnedPlace.block,
      `expected restarted server to serve saved place (expected ${turnedPlace.block}, got ${JSON.stringify(restored)})`);
    await ctx2.close();
  });

  await runner.check('large value beside a reading place leaves the place in its own small keepalive request on close', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    await page.goto(`${srv.baseUrl}/ui/index.html#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.shelf [role=option]', { timeout: 15000 });
    await page.evaluate(() => AX.store.settled());

    await page.evaluate(() => {
      window.__putLogs = [];
      const origFetch = window.fetch;
      window.fetch = function (u, init) {
        if (String(u?.url ?? u).endsWith('/api/state') && init?.method === 'PUT') {
          window.__putLogs.push({ keepalive: Boolean(init.keepalive), bytes: String(init.body || '').length, body: String(init.body || '') });
        }
        return origFetch.call(this, u, init);
      };
    });

    const targetPlace = { textId, block: blockIds[18], at: 12, sheet: 4, sheets: 12 };
    const big = 'x'.repeat(58000);
    await page.evaluate(({ w, targetPlace, big }) => {
      AX.store.set('test.large.blob', big);
      AX.store.set(`place.${w}`, targetPlace);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, { w: workId, targetPlace, big });

    await waitForCondition(async () => {
      const disk = await readDiskState(srv.archiveDir);
      return disk[`place.${workId}`]?.block === targetPlace.block;
    }, 'place persisted beside large value on hidden flush', 5000);

    const logs = await page.evaluate(() => window.__putLogs);
    const placePut = logs.find((l) => l.body.includes(`place.${workId}`));
    must(placePut, `expected PUT for place.${workId}, got ${JSON.stringify(logs)}`);
    must(placePut.keepalive === true, `expected place PUT on close to use keepalive: true, got ${JSON.stringify(placePut)}`);
    must(placePut.bytes < 4000 && !placePut.body.includes('test.large.blob'),
      `expected place PUT to travel alone without the 58 KB value (bytes=${placePut.bytes})`);
    await ctx.close();
  });

  await runner.check('refused sibling entries (400 and 413) never drop a reading place', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    await page.goto(`${srv.baseUrl}/ui/index.html#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.shelf [role=option]', { timeout: 15000 });
    await page.evaluate(() => AX.store.settled());

    await page.route('**/api/state', async (route) => {
      const req = route.request();
      if (req.method() !== 'PUT') return route.continue();
      const body = req.postData() || '';
      if (body.includes('place.bad400') || body.includes('test.bad400')) {
        return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'bad entry' }) });
      }
      if (body.includes('place.bad413') || body.includes('test.bad413')) {
        return route.fulfill({ status: 413, contentType: 'application/json', body: JSON.stringify({ error: 'too large' }) });
      }
      return route.continue();
    });

    const p400 = { textId, block: blockIds[24], at: 5, sheet: 6, sheets: 12 };
    await page.evaluate(({ w, p400 }) => {
      AX.store.set('test.bad400', 'reject-me');
      AX.store.set('place.bad400', { textId: 'bad', block: 'bad:1' });
      AX.store.set(`place.${w}`, p400);
    }, { w: workId, p400 });

    await waitForCondition(async () => {
      const disk = await readDiskState(srv.archiveDir);
      return disk[`place.${workId}`]?.block === p400.block;
    }, 'place persisted despite 400 refusal on sibling keys', 5000);

    const p413 = { textId, block: blockIds[29], at: 7, sheet: 7, sheets: 12 };
    await page.evaluate(({ w, p413 }) => {
      AX.store.set('test.bad413', 'reject-me');
      AX.store.set('place.bad413', { textId: 'bad', block: 'bad:2' });
      AX.store.set(`place.${w}`, p413);
    }, { w: workId, p413 });

    await waitForCondition(async () => {
      const disk = await readDiskState(srv.archiveDir);
      return disk[`place.${workId}`]?.block === p413.block;
    }, 'place persisted despite 413 refusal on sibling keys', 5000);

    await page.unroute('**/api/state');
    await ctx.close();
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(true).catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
