#!/usr/bin/env node
// Progressive Proof: a book you do not have yet is a first pull in one ink and the one you choose is printed in both; by night
// the two inks never lie on each other as pink; a title has the room its plate leaves; the marks of the sheet and its colour
// bar keep clear of the bar that scrolls; beside its details a book is its picture alone.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), srv = await startRealServer(), browser = await launchBrowser(), errors = [];
async function open(hash, light = 'day', size = [1280, 800]) {
  const c = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=${light}&nohint${hash}`); return p;
}
/** What each plate is printed with: how much of it is blue, vermilion, and both light inks on each other. */
const inks = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.st-book')].map((b) => {
  const c = b.querySelector('.p-plate'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = { blue: 0, red: 0, pink: 0 };
  for (let i = 0; i < d.length; i += 4) { const [r, g, z] = [d[i], d[i + 1], d[i + 2]]; if (r > 200 && z > 200 && g < 190) n.pink++; else if (z > r + 80) n.blue++; else if (r > z + 120) n.red++; }
  for (const k in n) n[k] = n[k] * 4 / d.length; return [b.id, { ...n, chosen: b.getAttribute('aria-selected') === 'true' }];
})));
const shelf = (p) => p.waitForSelector('.st-book[aria-selected=true] .p-plate');

try {
  for (const light of ['day', 'night']) await runner.check(`ten classics by ${light}: first pulls, and the chosen one printed`, async () => {
    const p = await open('#library/classics', light); await shelf(p);
    const look = async () => { const all = Object.entries(await inks(p)); assert.ok(all.length > 9); for (const [id, n] of all) { assert.ok(n.blue > .02, id + ' is blank'); assert.ok(n.pink < .01, `${id} is pink: ${n.pink}`); assert.equal(n.red > .005, n.chosen, `${id}: ${JSON.stringify(n)}`); } return all.find(([, n]) => n.chosen)[0]; };
    const first = await look(); await p.locator('.shelf').focus(); await p.keyboard.press('ArrowRight');
    await p.waitForFunction((id) => document.querySelector('.st-book[aria-selected=true]')?.id !== id, first); assert.notEqual(await look(), first);
    await p.context().close();
  });
  await runner.check('a title has the room its plate leaves', async () => {
    const p = await open('#library/classics'); await shelf(p); await p.evaluate(() => document.fonts.ready);
    const lines = await p.evaluate(() => [...document.querySelectorAll('.p-title')].filter((t) => t.textContent === 'Religio Medici').map((t) => { const r = document.createRange(); r.selectNodeContents(t); return r.getClientRects().length; })); assert.deepEqual(lines, [1]);
    await p.context().close();
  });
  const got = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub'), id = got?.work?.id || (await (await fetch(srv.baseUrl + '/api/works', { headers: srv.headers })).json().catch(() => ({}))).works?.[0]?.id;
  await runner.check('the marks and the colour bar keep clear of the bar that scrolls', async () => {
    for (const size of [[700, 800], [1280, 800], [1920, 1080]]) {
      const p = await open('#reader', 'day', size); await p.waitForSelector('.p-bar i');
      const at = await p.evaluate(() => [...document.querySelectorAll('.p-bar, .p-reg')].map((e) => e.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left, innerWidth - r.right])); assert.ok(at.length > 2);
      for (const r of at) assert.ok(Math.min(...r) >= 16, `${size}: ${r}`); await p.context().close();
    }
  });
  await runner.check('beside its details a book is its picture', async () => {
    const p = await open(`#library/${id}/details`); await shelf(p); assert.equal(await p.locator('.p-words').count(), 0);
    assert.equal(await p.locator('.st-book').getAttribute('aria-label').then((x) => !!x), true); await p.context().close();
  });
  await runner.check('by night empty-state and morning halftones never print pink where blue and vermilion meet', async () => {
    const p = await open('#errands', 'night', [1920, 1080]);
    await p.waitForSelector('canvas.no-proof');
    const checkCanvas = () => p.evaluate(() => {
      const all = [...document.querySelectorAll('canvas.no-proof')];
      let blue = 0, red = 0, pink = 0;
      for (const c of all) {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 200) continue;
          const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
          if (r > 200 && b > 200 && g < 190) pink++;
          else if (b > r + 60) blue++;
          else if (r > b + 100) red++;
        }
      }
      return { count: all.length, blue, red, pink };
    });
    const empty = await checkCanvas();
    assert.ok(empty.count > 0 && empty.blue > 100 && empty.red > 50, `empty-state halftone missing inks: ${JSON.stringify(empty)}`);
    assert.equal(empty.pink, 0, `empty-state night halftone printed pink: ${JSON.stringify(empty)}`);
    await p.evaluate(() => { location.hash = '#morning'; });
    await p.waitForSelector('.mn-month canvas.no-proof');
    await p.waitForTimeout(200);
    const morn = await checkCanvas();
    assert.ok(morn.count > 0 && morn.blue > 100 && morn.red > 50, `morning halftone missing inks: ${JSON.stringify(morn)}`);
    assert.equal(morn.pink, 0, `morning night halftone printed pink: ${JSON.stringify(morn)}`);
    await p.context().close();
  });
  await runner.check('no page threw an error', async () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
