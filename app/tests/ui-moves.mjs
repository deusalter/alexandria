#!/usr/bin/env node
// UI test: how the app moves (ui/js/mind/travel.js, turn in ui/js/themes.js, css/mind.css and the last lines of each theme.css). Another place, another
// light and another theme come in the theme's own manner, and a book opens out of its place. It takes nothing from you, and with less motion it just happens.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_THEMES, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const BOOK = '[role=option]:not([id^=book-ms-])', runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-moves-')), errors = [];
let srv = null, browser = null;
async function open(hash = '#library', less = false) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: less ? 'reduce' : 'no-preference' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(patient(15000));
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  // What the page said it was doing, each time it began.
  await p.addInitScript(() => { window.moved = []; document.addEventListener('DOMContentLoaded', () => { new MutationObserver((all) => { for (const m of all) { const now = m.target.dataset.moves; if (now) window.moved.push(now + (now === 'book' ? ' ' + m.target.style.getPropertyValue('--book-at') + ' ' + m.target.style.getPropertyValue('--book-size') : '')); } }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-moves'] }); }); });
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=day&nohint${hash}`); await p.waitForSelector('#main .page', { timeout: patient(45000) }); await p.evaluate(async () => { const { dress, fetchScreen } = await import('/ui/js/loader.js'), { places } = await import('/ui/js/places/index.js'), { themeOrder } = await import('/ui/js/themes.js'); await Promise.all([...Object.keys(places).map((n) => fetchScreen(n).catch(() => {})), ...themeOrder.map((id) => dress(id))]); }); await rests(p); await p.evaluate(async () => { (await import('/ui/js/themes.js')).pace.long = 1e9; window.moved.length = 0; }); return p; // however slow this computer is
}
/** Until nothing moves any more. */
const rests = (p) => p.waitForFunction(() => !document.documentElement.dataset.moves && !document.querySelector('.comes'));
const light = (p, is) => p.waitForFunction((is) => document.documentElement.dataset.light === is, is);

try {
  const line = 'We went along the shore, past the boats and the nets and the men who mended them.', walk = Array(40).fill(line);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser(); await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Long Walk', author: 'Ann Pell', chapters: [{ title: 'The Road', body: walk }] }), 'walk.epub');
  // While there is only this book: a draft that another window writes in would be the one that is chosen.
  await runner.check('a book opens out of the place where it stands', async () => {
    const at = BOOK + '[aria-selected=true]';
    const p = await open(); await p.waitForSelector(BOOK); await p.click(BOOK); await p.waitForSelector(at); await rests(p); await p.waitForFunction((at) => !document.querySelector(at).getAnimations().length, at); const book = await p.evaluate((at) => { const r = document.querySelector(at).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }, at);
    await p.click(at); await p.waitForSelector('.reader .blk'); await rests(p); const said = await p.evaluate(() => window.moved); assert.equal(said.length, 1, `${said}`); assert.match(said[0], /^book /); said[0].slice(5).split(' ').forEach((x, i) => assert.ok(Math.abs(parseFloat(x) - book[i]) < 40, `${said[0]} for a book at ${book}`)); assert.equal(await p.evaluate(() => document.documentElement.style.viewTransitionName), ''); await p.context().close();
  });
  const ms = await (await fetch(srv.baseUrl + '/api/manuscripts', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'The Lamp' }) })).json(), id = ms.manuscript?.id || ms.id;

  await Promise.all([
    runner.check('another place comes in the manner of the theme, and can be used at once', async () => {
      const p = await open(), at = (hash) => p.evaluate((hash) => { window.AX.go(hash); const main = document.getElementById('main'), box = main.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return { place: document.documentElement.dataset.surface, comes: main.classList.contains('comes'), page: !!main.querySelector('.page'), hit: !!hit && main.contains(hit), mask: getComputedStyle(main).maskImage.slice(0, 15) }; }, hash);
      assert.deepEqual(await at('#human-memory'), { place: 'human-memory', comes: true, page: true, hit: true, mask: 'linear-gradient' }); await rests(p); assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('main')).maskImage), 'none', 'the mask stays');
      assert.equal((await at('#human-memory/templates')).comes, false, 'within a place'); await p.context().close();
    }),
    runner.check('day turns into night over what you see, and leaves you the keyboard and your place', async () => {
      const p = await open('#studio/' + id); await p.waitForSelector('.cm-content'); await p.click('.cm-content'); await p.keyboard.type('Day turns');
      await p.evaluate(() => window.AX.toggleLight()); await p.keyboard.type(' into night'); await light(p, 'night'); await rests(p); assert.deepEqual(await p.evaluate(() => window.moved), ['light']); assert.ok(await p.evaluate(() => document.activeElement.classList.contains('cm-content')), 'the keyboard went elsewhere'); assert.match(await p.textContent('.cm-content'), /Day turns into night/);
      await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.page.library'); await rests(p); await p.evaluate(() => { document.getElementById('main').focus(); }); await p.keyboard.press('d'); await light(p, 'day'); await rests(p); await p.waitForTimeout(700); await p.keyboard.press('d'); await light(p, 'night'); await rests(p); await p.context().close();
    }),
    runner.check('what you choose is kept at once, and a second press counts although the first is not seen yet', async () => {
      const p = await open(), kept = (name, ...does) => p.evaluate(([name, does]) => { for (const it of does) window.AX.commands.run(it); return window.AX.store.get(name, null); }, [name, does]), order = await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder), third = order[(order.indexOf('mordant') + 2) % order.length];
      assert.equal(await kept('light', 'light'), 'night'); await light(p, 'night'); await rests(p); assert.equal(await kept('theme', 'theme', 'theme'), third);
      await p.waitForFunction((theme) => document.documentElement.dataset.theme === theme, third); await rests(p); assert.equal(await p.evaluate(() => document.documentElement.dataset.light), 'night'); await p.context().close();
    }),
    runner.check('another theme that you choose is laid over the last one, and the keyboard goes along', async () => {
      const p = await open('#settings/look'); await p.click('.look[data-id=proof]'); await p.waitForFunction(() => document.documentElement.dataset.theme === 'proof'); await rests(p); assert.deepEqual(await p.evaluate(() => window.moved), ['light']);
      assert.equal(await p.evaluate(() => document.activeElement.dataset.id), 'proof'); await p.keyboard.press('ArrowRight'); await p.waitForFunction(() => document.documentElement.dataset.theme !== 'proof'); await rests(p); assert.equal(await p.evaluate(() => document.activeElement.dataset.id === document.documentElement.dataset.theme && document.activeElement.getAttribute('aria-checked')), 'true'); await p.context().close();
    }),
    runner.check('with less motion it just happens, and so it does over the Graph', async () => {
      const p = await open('#library', true); assert.equal(await p.evaluate(() => { window.AX.go('#human-memory'); return document.querySelectorAll('.comes').length; }), 0); assert.equal(await p.evaluate(() => { window.AX.toggleLight(); return document.documentElement.dataset.light; }), 'night', 'not at once');
      await p.evaluate(() => window.AX.go('#library')); await p.waitForSelector(BOOK); await p.click(BOOK); await p.waitForSelector('.lib-flap:not([hidden]) .lib-flap-open'); await p.click('.lib-flap .lib-flap-open'); await p.waitForSelector('.reader .blk'); assert.deepEqual(await p.evaluate(() => window.moved), []); await p.context().close();
      const g = await open('#graph'); await g.evaluate(() => window.AX.toggleLight()); await g.waitForTimeout(100); assert.deepEqual(await g.evaluate(() => window.moved), []); await g.context().close();
    }),
    runner.check('every theme has a manner of its own, that begins with nothing and ends with all of it', async () => {
      const p = await open('#library', true), masks = {}, wrong = [], shot = async () => (await p.screenshot({ clip: { x: 0, y: 60, width: 1280, height: 700 } })).toString('base64');
      // By how many patches of four by four points two pictures differ. A hatched line that is smoothed another way is the same.
      const differ = (a, b) => p.evaluate(async (two) => { const [x, y] = await Promise.all(two.map(async (s) => { const m = await createImageBitmap(new Blob([Uint8Array.from(atob(s), (x) => x.charCodeAt(0))])), c = new OffscreenCanvas(m.width, m.height).getContext('2d'); c.drawImage(m, 0, 0); const d = c.getImageData(0, 0, m.width, m.height).data, W = m.width >> 2, all = new Float32Array(W * (m.height >> 2) * 3); for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) for (let k = 0; k < 3; k++) all[((y >> 2) * W + (x >> 2)) * 3 + k] += d[(y * m.width + x) * 4 + k] / 16; return all; })); let n = 0; const box = [1e4, 1e4, 0, 0]; for (let i = 0; i < x.length; i += 3) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 40) { n++; const at = [i / 3 % 320 * 4, Math.floor(i / 3 / 320) * 4 + 60]; box.splice(0, 4, ...at.map((v, k) => Math.min(v, box[k])), ...at.map((v, k) => Math.max(v, box[k + 2]))); } window.where = n && [box.join(), ...document.elementsFromPoint((box[0] + box[2]) / 2, (box[1] + box[3]) / 2).slice(0, 3).map((el) => el.className.baseVal ?? el.className)].join(' '); return n; }, [a, b]);
      for (const theme of ALL_THEMES) {
        await p.evaluate(async (theme) => { window.AX.userSetTheme(theme, { quiet: true }); await document.fonts.ready; }, theme); await p.waitForFunction((theme) => document.documentElement.dataset.theme === theme && document.querySelector('.shelf [role=option]'), theme); for (let was = '', now = await shot(); was !== now;) { await p.waitForTimeout(80); was = now; now = await shot(); }
        const lay = (n) => p.evaluate((n) => { const m = document.getElementById('main'); m.classList.toggle('comes', n !== null); m.style.setProperty('--laid', n ?? 1); return getComputedStyle(m).maskImage + getComputedStyle(m).maskSize; }, n), bare = (on) => p.evaluate((on) => { document.getElementById('main').style.opacity = on ? 0 : ''; }, on);
        // What is drawn late may come between two pictures: then they are taken again.
        let ends = 99, none = 99, at = '';
        for (let i = 0; i < 4 && (ends > 24 || none > 24); i++) { masks[theme] = await lay(1); const all = await shot(); await lay(null); ends = await differ(all, await shot()); if (ends > 24) at = await p.evaluate(() => window.where); await lay(0); const begins = await shot(); await lay(null); await bare(true); none = await differ(begins, await shot()); await bare(false); }
        if (ends > 24 || none > 24) wrong.push(`${theme}: ${none} seen before it begins, ${ends} missing at the end, ${at}`);
      }
      assert.deepEqual(wrong, []); assert.equal(new Set(Object.values(masks)).size, ALL_THEMES.length, 'two are the same'); await p.context().close();
    }),
  ]);
  await runner.check('and nothing went wrong meanwhile', () => assert.deepEqual([...new Set(errors)], []));
} finally {
  if (browser) await browser.close(); if (srv) await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
