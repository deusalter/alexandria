#!/usr/bin/env node
// UI test: a page with nothing on it yet stands in a large drawing of the theme's own (ui/js/nothing.js): it is there in every
// theme, no word stands on it, and a page that has something to show never fetches it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_THEMES, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-nothing-')), errors = [];
let srv = null, browser = null;
async function open(hash, size = [1280, 800]) {
  const c = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); p.drawings = []; p.on('request', (r) => { const m = /(\w+)\/nothing\.js/.exec(r.url()); if (m) p.drawings.push(m[1]); });
  await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector('.page'); return p;
}
/** The lines are there. The colour comes later, and much later where many browsers paint without a graphics card. */
const drawn = (p) => p.waitForSelector('.nothing:not([hidden]) .no-art.is-drawn canvas', { state: 'attached' });
const dry = (p) => p.waitForFunction(() => { const a = document.querySelector('.nothing:not([hidden]) .no-art.is-drawn'); return a && a.querySelector('canvas:not([data-old])') && !a.querySelector('[data-old]') && [...a.querySelectorAll('.no-colour')].every((x) => x.classList.contains('is-dry')); });
/** Wears another theme or light, and waits until the drawing is that one's. */
async function wear(p, theme, light) {
  await p.evaluate(async ([theme, light]) => { const is = document.documentElement.dataset; if (is.theme === theme && is.light === light) return; document.querySelectorAll('.no-art > *').forEach((x) => { x.dataset.old = ''; x.querySelectorAll?.('canvas').forEach((y) => { y.dataset.old = ''; }); }); const t = await import('/ui/js/themes.js'); t.setTheme(theme); t.setLight(light); }, [theme, light]);
  await p.waitForFunction(([theme, light]) => document.documentElement.dataset.theme === theme && document.documentElement.dataset.light === light, [theme, light]); await dry(p);
  // Its letters may come after its drawing, which then is drawn again around them.
  await p.evaluate(async () => { await document.fonts.ready; for (let i = 0; i < 3; i++) await new Promise((go) => { requestAnimationFrame(go); }); }); await dry(p);
}
/** How much of the page the drawing covers, from side to side and from top to bottom, and the words that stand on it. */
const look = (p) => p.evaluate(() => {
  const el = document.querySelector('.nothing'), box = el.getBoundingClientRect(), words = [];
  for (let walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), t; (t = walk.nextNode());) { const r = document.createRange(); r.selectNodeContents(t); for (const b of r.getClientRects()) if (b.width) words.push([t.textContent, { left: b.left, right: b.right, top: b.top + b.height * .08, bottom: b.bottom - b.height * .08 }]); } // what is above the tallest letter and below the lowest is not the word
  const on = new Map(), at = [Infinity, Infinity, -Infinity, -Infinity], reach = (l, t, r, b) => { at[0] = Math.min(at[0], l); at[1] = Math.min(at[1], t); at[2] = Math.max(at[2], r); at[3] = Math.max(at[3], b); };
  for (const c of el.querySelectorAll('.no-art canvas')) {
    const b = c.getBoundingClientRect(), k = c.width / c.clientWidth, data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, inked = (x, y, much = 64) => data[(y * c.width + x) * 4 + 3] > much;
    if (c.closest('.no-print')) { reach(b.left, b.top, b.right, b.bottom); for (const [w, r] of words) if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) on.set(w, 1); continue; }
    for (let y = 0; y < c.height; y += 3) for (let x = 0; x < c.width; x += 3) if (inked(x, y, 12)) reach(b.left + x / k, b.top + y / k, b.left + x / k, b.top + y / k);
    for (const [w, r] of words) { let n = 0, all = 0; for (let y = Math.max(0, Math.round((r.top - b.top) * k)); y < Math.min(c.height, (r.bottom - b.top) * k); y++) for (let x = Math.max(0, Math.round((r.left - b.left) * k)); x < Math.min(c.width, (r.right - b.left) * k); x++) { all++; if (inked(x, y)) n++; } if (n > all * .004) on.set(w, n / all); }
  }
  return { wide: (Math.min(at[2], box.right) - Math.max(at[0], box.left)) / box.width, high: (Math.min(at[3], box.bottom) - Math.max(at[1], box.top)) / box.height, on: [...on].map(([w, n]) => w + ' ' + n.toFixed(3)), over: el.scrollWidth - el.clientWidth };
});

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();
  await Promise.all([
    ...[['#days', [1280, 800], ['day', 'night']], ['#sources', [1920, 1080], ['day']], ['#sources', [900, 700], ['day']], ['#human-memory/trash', [1280, 800], ['day']]].map(([hash, size, lights]) => runner.check(`${hash} at ${size.join(' by ')}: every theme draws, large, and no word stands on it`, async () => {
      const p = await open(hash, size), wrong = [];
      for (const theme of ALL_THEMES) for (const light of lights) { await wear(p, theme, light); const s = await look(p); if (s.wide < .33 || s.high < .5 || s.on.length || s.over > 0) wrong.push(`${theme} by ${light}: ${JSON.stringify(s)}`); }
      assert.deepEqual(wrong, []); await p.context().close();
    })),
    runner.check('the drawing comes with the first page that needs it, not before; the keyboard is on the way out', async () => {
      const p = await open('#settings/look'); for (const hash of ['#settings/keys', '#library', '#human-memory']) { await p.evaluate((h) => window.AX.go(h), hash); await p.waitForTimeout(150); } assert.deepEqual(p.drawings, []);
      await p.evaluate(() => window.AX.go('#days')); await drawn(p); assert.deepEqual(p.drawings, ['js', 'mordant']); assert.equal(await p.locator('h1:visible').count(), 1);
      await p.locator('.nothing .primary').focus(); await p.keyboard.press('Enter'); await p.waitForFunction(() => location.hash.startsWith('#library'));
      await p.context().close();
    }),
    runner.check('an empty trash and a note that is gone keep your folders beside them; other light draws again where the page stays', async () => {
      const p = await open('#human-memory/trash'); await dry(p); assert.equal(await p.textContent('.nothing h1'), 'The trash is empty'); assert.ok(await p.isVisible('.nt-col') && !await p.isVisible('.nt-leaf'));
      const side = await p.evaluate(() => [document.querySelector('.nt-col').getBoundingClientRect().right, document.querySelector('.nothing').getBoundingClientRect()].map((x) => x.left ?? x)); assert.ok(side[1] >= side[0], `it lies beside them: ${side}`);
      await p.evaluate(() => window.AX.go('#human-memory/n/nope.md')); await p.waitForSelector('.nothing h1:has-text("This note is not here any more")'); await dry(p); await p.getByRole('link', { name: 'Back to the folder' }).waitFor();
      await p.evaluate(() => window.AX.go('#sources')); await dry(p); await wear(p, 'mordant', 'night'); await p.context().close();
    }),
    runner.check('a very long name is read from its first word', async () => {
      const p = await open('#days'); await dry(p); await p.evaluate(() => { document.querySelector('.nothing h1').textContent = 'The harbourmaster explained with considerable patience that nobody would keep the supply boat from landing'; });
      const wrong = []; for (const theme of ALL_THEMES) { await wear(p, theme, 'day'); const s = await p.evaluate(() => [document.querySelector('.nothing h1'), document.querySelector('.nothing')].map((x) => x.getBoundingClientRect().top)); if (s[0] < s[1]) wrong.push(`${theme} ${s}`); } assert.deepEqual(wrong, []); await p.context().close();
    }),
    runner.check('Settings: the drawing lies in the room below the lines, and goes where there is none', async () => {
      const p = await open('#settings/backup', [1920, 1080]); await dry(p); const where = () => p.evaluate(() => { const e = document.querySelector('.nothing.bare'); return [e.hidden, e.textContent, e.getBoundingClientRect().top - document.querySelector('.set-part').getBoundingClientRect().bottom]; });
      const [hidden, words, under] = await where(); assert.deepEqual([hidden, words], [false, '']); assert.ok(under > 0, `${under} below them`);
      await p.setViewportSize({ width: 1280, height: 420 }); await p.waitForFunction(() => document.querySelector('.nothing.bare').hidden); await p.context().close();
    }),
  ]);
  await runner.check('your words and proposed notes stand in it too', async () => {
    for (const [hash, name] of [['#human-memory/words', 'No words yet'], ['#proposed', 'Proposed notes']]) { const p = await open(hash, [900, 700]); await dry(p); const s = await look(p); assert.deepEqual([await p.locator('h1:visible').allTextContents(), s.on, s.wide > .33 && s.high > .5], [[name], [], true], hash); await p.context().close(); }
  });
  await runner.check('and nothing went wrong meanwhile', () => assert.deepEqual(errors, []));
} finally {
  if (browser) await browser.close(); if (srv) await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
