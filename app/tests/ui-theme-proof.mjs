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
  await runner.check('Departure Mono uses device-pixel whole multiples where close, never under 13px, and primary actions use Proof cobalt', async () => {
    for (const [dpr, expectNav] of [[1, 17.09], [1.25, 17.6]]) {
      const c = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr, reducedMotion: 'reduce' });
      await authenticateContext(c, srv);
      const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
      await p.waitForSelector('.primary');
      const lib = await p.evaluate(() => {
        const nav = getComputedStyle(document.querySelector('#head .place'));
        const act = getComputedStyle(document.querySelector('.primary'));
        return { navPx: parseFloat(nav.fontSize), navAdj: nav.fontSizeAdjust, actBg: act.backgroundColor, actPx: parseFloat(act.fontSize), actAdj: act.fontSizeAdjust };
      });
      assert.ok(Math.abs(lib.navPx - expectNav) < .15, `dpr=${dpr} nav size: ${JSON.stringify(lib)}`);
      assert.equal(lib.navAdj, 'none', `dpr=${dpr} nav font-size-adjust must be none`);
      assert.equal(lib.actBg, 'rgb(46, 64, 214)', `night primary press must be Proof cobalt: ${lib.actBg}`);
      assert.equal(lib.actAdj, 'none');
      if (dpr === 1) assert.equal(lib.actPx, 22, `primary press at 100% snaps to 22px (2x native): ${lib.actPx}`);
      await p.evaluate(() => { location.hash = '#reader'; });
      await p.waitForSelector('.book .text-head .chap');
      const read = await p.evaluate(() => {
        const chap = getComputedStyle(document.querySelector('.book .text-head .chap'));
        const foot = getComputedStyle(document.querySelector('.read-foot button'));
        const pn = document.querySelector('.pn') ? parseFloat(getComputedStyle(document.querySelector('.pn')).fontSize) : 13;
        return { chapPx: parseFloat(chap.fontSize), chapAdj: chap.fontSizeAdjust, footPx: parseFloat(foot.fontSize), pn };
      });
      assert.ok(read.chapPx >= 13 && read.footPx >= 13 && read.pn >= 13, `nothing in Proof under 13px: ${JSON.stringify(read)}`);
      assert.equal(read.chapAdj, 'none');
      await c.close();
    }
  });
  await runner.check('no page threw an error', async () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
