#!/usr/bin/env node
// Tacet's contents of a book: each chapter has the note that is as long as it, and a dot where you marked something.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
// The chapter in the middle has 400 words; the others are longer or shorter by halves, and a few beyond the last value.
const lengths = { 'Double whole': [3200, -1], Whole: [1600, 0], Half: [800, 1], Quarter: [400, 2], 'Quarter again': [420, 2], Eighth: [200, 3], Sixteenth: [100, 4], 'Thirty-second': [50, 5], 'A few words': [12, 5], 'A long name for a chapter that is longer than any other and has to run over several lines': [5000, -1], 'Nearly a half': [700, 1] };
const names = Object.keys(lengths), sizes = names.map((n) => lengths[n][0]);
const words = (n) => Array.from({ length: Math.ceil(n / 100) }, (_, k) => Array.from({ length: Math.min(100, n - k * 100) }, (_, i) => ['water', 'stone', 'wind', 'grass'][(i + k) % 4]).join(' ') + '.');
const srv = await startRealServer(), browser = await launchBrowser();
try {
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Book of Lengths', chapters: sizes.map((n, i) => ({ title: names[i], body: words(n) })) }), 'lengths.epub');
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  const texts = async () => page.evaluate(async () => (await window.ALEXANDRIA.loadWorkTexts(window.ALEXANDRIA.works[0].id), window.ALEXANDRIA.texts).map((t) => ({ id: t.id, title: t.title, words: t.words })));
  const open = async (id, theme = 'tacet') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${theme}&light=day#${id ? 'reader/' + id : 'library'}`); if (!id) return page.waitForFunction(() => window.ALEXANDRIA?.texts.length > 0); await page.waitForSelector('[data-block]'); await page.locator('.read-foot').getByRole('button', { name: 'Contents', exact: true }).click(); await page.waitForSelector('.page-panel .pp-row.chapter'); if (theme === 'tacet') await page.waitForSelector('.t-value'); };
  const rows = () => page.evaluate(() => [...document.querySelectorAll('.page-panel .pp-row.chapter')].map((r) => ({ name: r.querySelector('.pp-t').textContent, value: r.querySelector('.t-value')?.dataset.value, dot: !!r.querySelector('.yours') })));
  await open(null); const all = await texts(), id = (name) => all.find((t) => t.title === name).id;

  await runner.check('each chapter has the note that is as long as it, against the one of middling length', async () => {
    await open(id('Half')); const seen = Object.fromEntries((await rows()).map((r) => [r.name, r.value]));
    assert.deepEqual(names.map((n) => Number(seen[n])), names.map((n) => lengths[n][1]));
  });
  await runner.check('a dot stands under the chapters you marked, and under no other', async () => {
    assert.ok((await rows()).every((r) => !r.dot)); const textId = id('Quarter'), block = await page.evaluate(async ([t, token]) => { const r = await fetch('/api/texts/' + t, { headers: { 'X-Alexandria-Token': token } }).then((x) => x.json()); return ((r.text || r).blocks).find((b) => /water/.test(b.text)).id; }, [textId, srv.token]);
    const r = await fetch(srv.baseUrl + '/api/annotations', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ textId, block, start: 0, end: 5, quote: 'water', kind: 'mark' }) }); assert.ok(r.ok, String(r.status));
    await open(id('Half')); assert.deepEqual((await rows()).filter((x) => x.dot).map((x) => x.name), ['Quarter']);
  });
  await runner.check('no note lies on a name or outside its line, in a wide window and in a small one', async () => {
    for (const width of [1920, 1280, 700]) {
      await page.setViewportSize({ width, height: 800 }); await open(id('Half'));
      const bad = await page.evaluate(() => [...document.querySelectorAll('.page-panel .pp-row.chapter')].filter((r) => { const t = document.createRange(); t.selectNodeContents(r.querySelector('.pp-t')); const box = r.getBoundingClientRect(), a = t.getBoundingClientRect(); return [...r.querySelectorAll('.t-value > *')].some((p) => { const b = p.getBoundingClientRect(); return b.left < a.right || b.top < box.top || b.bottom > box.bottom + 1 || b.right > box.right; }); }).map((r) => r.textContent));
      assert.deepEqual(bad, [], String(width));
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('what is found in the book keeps its notes, and another theme has none', async () => {
    await open(id('Half')); await page.keyboard.type('eighth'); await page.waitForFunction(() => document.querySelectorAll('.page-panel .pp-row.chapter').length === 1 && document.querySelector('.page-panel .t-value')?.dataset.value === '3');
    await open(id('Half'), 'mordant'); assert.equal(await page.locator('.t-value').count(), 0);
  });
  await runner.check('the notes go with the theme while the contents are open, and come back with it', async () => {
    await open(id('Half')); const wear = async (theme) => { await page.evaluate(async (t) => (await import('/ui/js/themes.js')).setTheme(t), theme); await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme); }, shown = () => page.locator('.page-panel .t-value:visible').count(), all = await shown(); assert.ok(all >= names.length);
    await wear('mordant'); assert.equal(await page.locator('.page-panel .pp-row.chapter:visible').count(), all, 'the contents are still open'); assert.equal(await shown(), 0); await wear('tacet'); await page.waitForFunction((n) => [...document.querySelectorAll('.page-panel .t-value')].filter((e) => e.getClientRects().length).length === n, all);
  });
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
