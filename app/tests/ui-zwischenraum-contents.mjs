#!/usr/bin/env node
// Zwischenraum: in the contents of a book lies a strip of film under each chapter. That it says the truth: as many frames
// as the chapter is long, developed as far as you have come, red where you marked; and that it touches no name.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), srv = await startRealServer(), browser = await launchBrowser(), errors = [];
const call = async (url, body) => { const r = await fetch(srv.baseUrl + url, { method: body ? 'POST' : 'GET', headers: { ...srv.headers, 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) }); assert.ok(r.ok, `${url}: ${r.status}`); return r.json(); };
const LINE = 'The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure.', LONG = [10, 40, 20, 1];
const chapters = LONG.map((n, i) => ({ title: ['Benchmarks', 'White Paper and the Empty Bay, with a Name That Needs More than One Line in Any Panel', 'Fog', 'Ebb'][i], body: Array(n).fill(LINE) }));
const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Soundings', chapters }), 'soundings.epub'), { texts } = await call(`/api/works/${work.id}/texts?include=blocks`), textOf = (i) => texts.find((t) => t.title.startsWith(chapters[i].title.slice(0, 6)));
const mark = (i, share) => { const t = textOf(i), all = t.blocks.filter((b) => b.text === LINE), block = all[Math.floor(share * all.length)]; return call('/api/annotations', { textId: t.id, block: block.id, start: 0, end: 13, quote: LINE.slice(0, 13), kind: 'mark' }); };
await mark(1, 0.5); await mark(1, 0.51); await mark(2, 0.9);
const open = async (i, { theme = 'zwischenraum', light = 'day', width = 1280, height = 800 } = {}) => {
  const c = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#reader/${textOf(i).id}`); await p.waitForSelector('#main [data-block]'); await p.waitForFunction(() => document.querySelector('.read-thread')?.style.getPropertyValue('--at')); await p.locator('.read-foot button', { hasText: 'Contents' }).click(); await p.waitForSelector('.pp-row.chapter'); return p;
};
const strips = (p) => p.evaluate(() => [...document.querySelectorAll('.pp-row.chapter')].map((r) => { const s = r.querySelector('.z-strip'); return s && { name: r.querySelector('.pp-t').textContent.slice(0, 6), frames: Number(s.dataset.frames), read: Number(s.dataset.read), red: s.dataset.red.split(' ').filter(Boolean).map(Number) }; }));
try {
  const p = await open(2); await p.waitForSelector('.z-strip'); const all = await strips(p), of = (i) => all.find((s) => chapters[i].title.startsWith(s.name));
  await runner.check('a chapter has as many frames as it is long, and the shortest has one', () => {
    assert.ok(all.every(Boolean)); const most = Math.max(...all.map((s) => s.frames)); assert.equal(of(1).frames, most); assert.ok(most >= 20, `${most}`);
    assert.ok(Math.abs(of(0).frames - most / 4) <= 1 && Math.abs(of(2).frames - most / 2) <= 1, JSON.stringify(all)); assert.equal(of(3).frames, 1);
  });
  await runner.check('the frames are developed up to where you are, and not after', () => { for (const i of [0, 1]) assert.equal(of(i).read, of(i).frames); assert.ok(of(2).read < of(2).frames * 0.2, JSON.stringify(of(2))); assert.equal(of(3).read, 0); });
  await runner.check('red are the frames you marked something in: two marks in one place are one', () => { assert.deepEqual(of(0).red, []); assert.equal(of(1).red.length, 1); assert.ok(Math.abs(of(1).red[0] / of(1).frames - 0.5) < 0.08, JSON.stringify(of(1))); assert.equal(of(2).red.length, 1); assert.ok(of(2).red[0] / of(2).frames > 0.75); });
  await runner.check('it is not read out, and takes no room from the names', async () => {
    assert.equal(await p.locator('.z-strip:not([aria-hidden=true])').count(), 0); assert.equal((await p.locator('.z-strip').allTextContents()).join(''), '');
    const rows = (q) => q.evaluate(() => [...document.querySelectorAll('.pp-row.chapter')].map((r) => Math.round(r.getBoundingClientRect().height))), here = await rows(p); await p.addStyleTag({ content: '.z-strip { display: none !important; }' }); assert.deepEqual(await rows(p), here);
  });
  await runner.check('it is drawn again when you find a chapter by its name, and when you come back to the list', async () => {
    await p.locator('.pp-find:not(.lw-word)').fill('Fog'); await p.waitForFunction(() => document.querySelectorAll('.pp-row.chapter').length === 1 && document.querySelectorAll('.z-strip').length === 1); assert.deepEqual((await strips(p))[0].frames, of(2).frames);
    await p.locator('.pp-find:not(.lw-word)').fill(''); await p.waitForFunction((n) => document.querySelectorAll('.z-strip').length === n, all.length);
  });
  await runner.check('another theme has none, also when it is put on while the list is open', async () => {
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant'); assert.equal(await p.locator('.z-strip:visible').count(), 0);
    const q = await open(2, { theme: 'mordant' }); assert.equal(await q.locator('.z-strip').count(), 0); await q.context().close();
  });
  await runner.check('they come when this theme is put on while the list is open, and again after another', async () => {
    const q = await open(2, { theme: 'mordant' }), wear = (id) => q.evaluate(async (x) => { (await import('/ui/js/themes.js')).setTheme(x); }, id), seen = (n) => q.waitForFunction((want) => [...document.querySelectorAll('.pp-row.chapter .z-strip')].filter((s) => s.checkVisibility()).length === want, n);
    if (await q.locator('.pp-row.chapter:visible').count()) { await wear('zwischenraum'); await seen(all.length); await wear('mordant'); await seen(0); await wear('zwischenraum'); await seen(all.length); } else assert.fail('the list is closed'); await q.context().close();
  });
  await runner.check('a mark whose paragraph is not known is drawn nowhere', async () => {
    const made = await p.evaluate(async ([lost, words]) => { const k = await import('/ui/js/theme-kit.js'), own = k.A.annotationsOn, out = []; const { strip } = await import('/ui/themes/zwischenraum/strip.js'); (await import('/ui/js/themes.js')).setTheme('zwischenraum');
      for (const target of [`${lost}:nowhere`, `${lost}:9999`, undefined]) { k.A.annotationsOn = (id) => (id === lost ? [{ id: 'a-x', target, start: 0, quote: words }] : own.call(k.A, id)); strip(document.querySelector('.reading-host > .page-panel')); out.push([...document.querySelectorAll('.pp-row.chapter')].find((r) => r._place.textId === lost).querySelector('.z-strip').dataset.red); }
      k.A.annotationsOn = own; return out; }, [textOf(0).id, LINE.slice(0, 13)]); assert.deepEqual(made, ['', '', '']);
  });
  await p.context().close();
  for (const [width, height, light] of [[1280, 800, 'night'], [1920, 1080, 'day'], [700, 800, 'day']]) await runner.check(`no strip lies on a name or leaves the list, at ${width}×${height}`, async () => {
    const q = await open(1, { width, height, light }); await q.waitForSelector('.z-strip');
    const bad = await q.evaluate(() => { const list = document.querySelector('.pp-list'), right = list.getBoundingClientRect().left + list.clientWidth, out = []; const names = [...document.querySelectorAll('.pp-row .pp-t')].flatMap((t) => { const r = document.createRange(); r.selectNodeContents(t); const size = parseFloat(getComputedStyle(t).fontSize); return [...r.getClientRects()].map((b) => ({ left: b.left, right: b.right, top: b.top, base: (b.top + b.bottom) / 2 + size * 0.35 })); });
      for (const s of document.querySelectorAll('.z-strip')) { const b = s.getBoundingClientRect(); if (b.right > right + 0.5) out.push(['leaves', b.right, right]); for (const n of names) if (b.left < n.right && b.right > n.left && b.top < n.base && b.bottom > n.top + 3) out.push(['lies on a name', b.top, n]); } return out; });
    assert.deepEqual(bad, []); await q.context().close();
  });
  await runner.check('no errors', () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
