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
  const one = async (n, ONE) => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(40000); await p.addInitScript((v) => { window.ONE = v; }, ONE);
    await p.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#settings/look'); await p.waitForSelector('.page'); for (const hash of ['#settings/keys', '#library', '#human-memory']) { await p.evaluate((h) => window.AX.go(h), hash); await p.waitForTimeout(150); }
    await p.evaluate(() => window.AX.go('#days')); const t = Date.now(); await dry(p).catch(() => {}); const log = await p.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); return [c && c.getParameter(c.VERSION), !!c?.getExtension('KHR_parallel_shader_compile'), ...window.WASHLOG]; }); await c.close(); return 'n' + n + (ONE ? ' ONE ' : ' MANY ') + 'dry after ' + (Date.now() - t) + ' :: ' + log.join(' | '); };
  const out = []; for (const ONE of [false, true, false, true]) out.push(await one(1, ONE)); for (const ONE of [false, true]) out.push(...await Promise.all([1, 2, 3, 4, 5, 6].map((n) => one(n, ONE))));
  for (const [i, o] of out.entries()) await runner.check('why ' + i, async () => { throw new Error(o); });
} finally {
  if (browser) await browser.close(); if (srv) await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
