#!/usr/bin/env node
// First light: a page is seen with its own faces, or not yet. Nothing on it changes its face or its place before your eyes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner, ALL_THEMES } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-first-light-'));
await generateSyntheticArchive({ archiveDir: archive, books: 3, chapters: 3, notes: 6, manuscripts: 1, memories: 4, seed: 11, force: true });
const firstWork = fs.readdirSync(path.join(archive, 'books'))[0];
const firstMeta = JSON.parse(fs.readFileSync(path.join(archive, 'books', firstWork, 'meta.json'), 'utf8'));
fs.mkdirSync(path.join(archive, 'reading', 'sessions'), { recursive: true });
fs.writeFileSync(path.join(archive, 'reading', 'sessions', '2026-01.jsonl'), JSON.stringify({
  id: 'first-light-0', book: firstMeta.id || firstWork, chapter: firstMeta.textIds?.[0] || `${firstMeta.id || firstWork}-01`, kind: 'read',
  start: '2026-01-02T18:00:00Z', end: '2026-01-02T18:02:00Z',
  seconds: 120, words: 440, from: 0, to: 440, printed: false, pages: 1.76, paceWords: 440, paceSeconds: 120,
}) + '\n');
const [srv, browser] = await Promise.all([startRealServer({ archiveDir: archive, keepArchive: true }), launchBrowser()]);

/** Opens the app with its faces arriving late, and writes down, frame by frame, how wide the words are that can be seen. */
async function open(theme, hash, late = 120) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript(() => {
    window.requestIdleCallback = () => 0; // what the app fetches in advance stays away
    const was = new Map(), told = (window.changed = []);
    window.seenAt = null;
    const look = () => {
      const main = document.getElementById('main'), held = main?.getAnimations().some(a => a.playState === 'paused'); // where its movement begins nothing of it is seen
      const words = [...document.querySelectorAll('#head .wordmark, #places a, #tools .tool, #main h1, #main h2, #main .blk, #main .cm-line, #main button, #main a')].filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !(held && main.contains(el)) && el.getClientRects().length).slice(0, 160);
      if (words.length && main?.firstElementChild) window.seenAt ??= performance.now();
      const head = document.getElementById('head'), headLeft = head ? head.getBoundingClientRect().left : 0;
      for (const el of words) {
        const r = el.getBoundingClientRect(), x = head?.contains(el) ? r.left - headLeft : r.left, now = [x, r.width, r.height].map(Math.round), before = was.get(el);
        if (before && now.some((n, i) => Math.abs(n - before[i]) > 1)) told.push(`${el.id || el.className || el.tagName} “${el.textContent.slice(0, 24)}”: ${before} → ${now}`);
        was.set(el, now);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const page = await ctx.newPage();
  await page.route('**/*.woff2', async r => { await new Promise(done => setTimeout(done, late)); await r.continue().catch(() => {}); });
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&fresh=1${hash}`);
  await page.waitForFunction(() => window.seenAt != null);
  return { ctx, page };
}
const rested = page => page.evaluate(async () => { await document.fonts.ready; for (let i = 0; i < 12; i++) await new Promise(r => requestAnimationFrame(r)); return window.changed; });
/** What went wrong in these themes, three at a time. On a full machine a page may be shown before its faces, because nothing holds it for
    long: what goes wrong is looked at twice more by itself, and is wrong if it always is. */
const wrongIn = async (all, fn) => {
  const left = [...all], again = [], wrong = [];
  await Promise.all([1, 2, 3].map(async () => { while (left.length) { const theme = left.shift(); if ((await fn(theme)).length) again.push(theme); } }));
  for (const theme of again) { const [one, two] = [await fn(theme), await fn(theme)]; if (one.length && two.length) wrong.push(...two); }
  return wrong;
};

try {
  const work = fs.readdirSync(path.join(archive, 'books'))[0];
  for (const hash of ['#library', '#reader/' + work, '#morning']) await runner.check(`${hash.split('/')[0]} opens in its own faces in every theme, and no word changes its width or place afterwards`, async () => {
    const wrong = await wrongIn(ALL_THEMES, async theme => {
      const { ctx, page } = await open(theme, hash);
      const changed = await rested(page);
      await ctx.close();
      return changed.length ? [`${theme}: ${changed.slice(0, 3).join('; ')}`] : [];
    });
    assert.deepEqual(wrong, []);
  });

  await runner.check('nor does one on any place you go to for the first time', async () => {
    const draft = fs.readdirSync(path.join(archive, 'manuscripts'))[0];
    const wrong = await wrongIn(['mordant', 'habitus', 'tacet'], async theme => {
      const found = [];
      const { ctx, page } = await open(theme, '#library');
      await rested(page);
      for (const hash of ['#reader/' + work, '#morning', '#studio/' + draft, '#human-memory', '#sources', '#settings']) {
        await page.evaluate(async to => {
          const before = document.querySelector('#main > *'); window.changed.length = 0; location.hash = to;
          while (document.querySelector('#main > *') === before || !document.querySelector('#main > *')) await new Promise(r => requestAnimationFrame(r));
          for (const end = performance.now() + 600; performance.now() < end;) await new Promise(r => requestAnimationFrame(r));
        }, hash);
        const changed = await rested(page);
        if (hash.startsWith('#reader/')) {
          const hasDoor = await page.evaluate(() => Boolean(document.querySelector('.read-door')));
          if (!hasDoor) found.push(`${theme} #reader: .read-door did not appear`);
        }
        if (changed.length) found.push(`${theme} ${hash.split('/')[0]}: ${changed.slice(0, 4).join('; ')}`);
      }
      await ctx.close();
      return found;
    });
    assert.deepEqual(wrong, []);
  });

  await runner.check('the morning page is seen with its drawing, unless that takes long', async () => {
    const { ctx, page } = await open('mordant', '#library', 0);
    const [drawn, took] = await page.evaluate(async () => {
      const from = performance.now(); location.hash = '#morning';
      while (!document.querySelector('.morning') || window.AX.state.place?.late) await new Promise(r => requestAnimationFrame(r));
      await window.AX.state.place.arriving;
      return [Boolean(document.querySelector('.mn-month.is-drawn')), performance.now() - from];
    });
    assert.ok(drawn || took >= 400, `without its drawing after ${Math.round(took)} ms`);
    await ctx.close();
  });

  await runner.check('faces that do not come hold the page for a moment only', async () => {
    const { ctx, page } = await open('mordant', '#library', 20000);
    const after = await page.evaluate(() => window.seenAt - performance.getEntriesByType('resource').find(e => e.name.includes('/js/shell.js')).responseEnd);
    assert.ok(after < 4500, `seen ${Math.round(after)} ms after the app was there`);
    await ctx.close();
  });
} finally {
  await browser.close();
  await srv.stop(false);
  fs.rmSync(archive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
