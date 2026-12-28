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
  await runner.check('Departure Mono stays >= 13px with bars within 2px across 100/125/150/200%, primary actions use Proof cobalt, and other themes are untouched', async () => {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      const c = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr, reducedMotion: 'reduce' });
      await authenticateContext(c, srv);
      const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
      await p.waitForSelector('.primary');
      await p.evaluate(() => document.fonts.ready);
      const lib = await p.evaluate(() => {
        const act = getComputedStyle(document.querySelector('.primary'));
        return { actBg: act.backgroundColor, actFg: act.color, actPx: parseFloat(act.fontSize), actAdj: act.fontSizeAdjust };
      });
      assert.equal(lib.actBg, 'rgb(46, 64, 214)', `night primary press must be Proof cobalt: ${lib.actBg}`);
      assert.equal(lib.actFg, 'rgb(236, 234, 226)', `night primary press ink: ${lib.actFg}`);
      assert.equal(lib.actAdj, 'none');
      if (dpr === 1) assert.equal(lib.actPx, 22, `primary press at 100% snaps to 22px: ${lib.actPx}`);
      await p.evaluate(async () => { (await import('/ui/js/themes.js')).setLight('day', { quiet: true }); });
      const dayAct = await p.evaluate(() => {
        const act = getComputedStyle(document.querySelector('.primary'));
        return { bg: act.backgroundColor, fg: act.color };
      });
      assert.equal(dayAct.bg, 'rgb(43, 59, 217)', `day primary press must be Proof cobalt: ${dayAct.bg}`);
      assert.equal(dayAct.fg, 'rgb(244, 243, 238)', `day primary press ink: ${dayAct.fg}`);
      await p.evaluate(() => { location.hash = '#reader'; });
      await p.waitForSelector('.book .text-head .chap');
      await p.evaluate(() => document.fonts.ready);
      const bars = await p.evaluate(() => {
        const widths = () => ['#places', '#tools', '.read-foot .acts:not(.far)', '.read-foot .acts.far'].map((s) => document.querySelector(s)?.getBoundingClientRect().width || 0);
        const now = widths();
        const dmEls = [...document.querySelectorAll('body *')].filter((e) => {
          const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false;
          const txt = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).join('');
          return txt && getComputedStyle(e).fontFamily.includes('Departure Mono');
        });
        const minPx = Math.min(...dmEls.map((e) => parseFloat(getComputedStyle(e).fontSize)));
        const navAdj = getComputedStyle(document.querySelector('#head .place')).fontSizeAdjust;
        const chapAdj = getComputedStyle(document.querySelector('.book .text-head .chap')).fontSizeAdjust;
        // Compare against un-snapped baseline (font-size-adjust: .47 with standard scale tokens)
        const base = document.createElement('style');
        base.textContent = '#head { font-size: var(--t-3) !important; font-size-adjust: .47 !important; } #head .place, #head .tool { font-size: inherit !important; font-size-adjust: inherit !important; } .read-foot button { font-size: var(--t-2) !important; font-size-adjust: .47 !important; }';
        document.head.append(base);
        const before = widths();
        base.remove();
        return { minPx, navAdj, chapAdj, diffs: now.map((w, i) => +(w - before[i]).toFixed(2)) };
      });
      assert.ok(bars.minPx >= 13, `dpr=${dpr}: pixel letter under 13px: ${bars.minPx}`);
      assert.equal(bars.navAdj, 'none', `dpr=${dpr}: nav font-size-adjust`);
      assert.equal(bars.chapAdj, 'none', `dpr=${dpr}: chap font-size-adjust`);
      assert.ok(bars.diffs.every((d) => d <= 2), `dpr=${dpr}: bar wider by >2px: ${JSON.stringify(bars.diffs)}`);
      // Check switching away to every other theme leaves zero Proof overrides behind
      if (dpr === 1) {
        await p.evaluate(() => { location.hash = '#library'; });
        await p.waitForSelector('.primary');
        const others = ['mordant', 'legenda', 'engine', 'fairsheet', 'glossa', 'habitus', 'lucerna', 'selvedge', 'tacet', 'zwischenraum'];
        for (const t of others) {
          const check = await p.evaluate(async (name) => {
            (await import('/ui/js/themes.js')).setTheme(name, { quiet: true });
            const root = document.documentElement.style;
            const left = ['--pf-t1', '--pf-t2', '--pf-t3', '--pf-t4', '--pf-rt1', '--pf-rt2', '--pf-rt3'].filter((k) => root.getPropertyValue(k));
            const nav = getComputedStyle(document.querySelector('#head .place'));
            const act = getComputedStyle(document.querySelector('.primary'));
            return { name, left, navAdj: nav.fontSizeAdjust, actBg: act.backgroundColor };
          }, t);
          assert.deepEqual(check.left, [], `${t} kept Proof CSS variables`);
          assert.equal(check.navAdj, '0.47', `${t} lost font-size-adjust: ${check.navAdj}`);
          assert.notEqual(check.actBg, 'rgb(46, 64, 214)', `${t} took Proof night cobalt`);
          assert.notEqual(check.actBg, 'rgb(43, 59, 217)', `${t} took Proof day cobalt`);
        }
      }
      await c.close();
    }
  });
  await runner.check('no page threw an error', async () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
