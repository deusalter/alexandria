#!/usr/bin/env node
// By shelf: every book you are reading stands in Reading (none disappear into era shelves),
// and each group heading stands once, over its first row, on both bookcase shelves and grids without overlap.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-byshelf-'));
const errors = [];

function seedBook(id, meta) {
  const bdir = path.join(dir, 'books', id);
  fs.mkdirSync(path.join(bdir, 'chapters'), { recursive: true });
  fs.writeFileSync(path.join(bdir, 'meta.json'), JSON.stringify({
    id,
    title: meta.title,
    author: meta.author || 'Ada Wick',
    year: meta.year,
    status: meta.status || 'unread',
    progress: meta.progress ?? 0,
    lastOpened: meta.lastOpened || null,
    acquired: meta.acquired || '2026-01-01',
    heightMm: 210,
    spineMm: 26,
    chapters: [{ id: `${id}-01`, title: 'Chapter 1', file: 'chapters/01.md' }],
  }));
  fs.writeFileSync(path.join(bdir, 'chapters', '01.md'), '# Chapter 1\n\nSalt air over the breakwater.\n');
}

// 7 books actively being read, 1 finished/rereading at 100%, 7 finished, 12 unread across eras.
for (let i = 1; i <= 7; i++) {
  seedBook(`w-read-${i}`, {
    title: `Reading Log Number ${i}`,
    year: 1900 + i * 10,
    status: 'reading',
    progress: 0.15 + i * 0.08,
    lastOpened: `2026-06-${String(20 - i).padStart(2, '0')}T10:00:00Z`,
  });
}
seedBook('w-reread-done', {
  title: 'Completed Rereading Volume',
  year: 1945,
  status: 'rereading',
  progress: 1,
  lastOpened: '2026-06-19T09:00:00Z',
});
for (let i = 1; i <= 7; i++) {
  seedBook(`w-fin-${i}`, {
    title: `Finished Chronicle ${i}`,
    year: 1810 + i * 20,
    status: 'read',
    progress: 1,
    lastOpened: `2026-05-${String(20 - i).padStart(2, '0')}T10:00:00Z`,
  });
}
for (let i = 1; i <= 14; i++) {
  seedBook(`w-wait-${i}`, {
    title: `Waiting Monograph ${i}`,
    year: 1650 + i * 25,
    status: 'unread',
    progress: 0,
    acquired: `2026-04-${String(25 - i).padStart(2, '0')}`,
  });
}

let srv = null, browser = null, context = null;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);

  const openTheme = async (theme) => {
    const p = await context.newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#library`, { timeout: 45000 });
    await p.waitForSelector('.page.library .shelf [id^="book-"]');
    await p.evaluate(() => { window.AX.store.set('libSort', 'room'); window.AX.store.set('libShow', 'all'); });
    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('.page.library .shelf [id^="book-"]');
    await p.waitForFunction(() => document.querySelectorAll('.m-row, .st-row').length >= 2);
    return p;
  };

  await runner.check('By shelf keeps all seven books being read in Reading, and leaves 100% read out of it', async () => {
    const p = await openTheme('proof');
    const firstRows = await p.evaluate(() => {
      const rows = [...document.querySelectorAll('.st-row')];
      return rows.slice(0, 3).map((r) => ({
        names: [...r.querySelectorAll('.st-group')].map((n) => ({ text: n.textContent.trim(), left: Math.round(parseFloat(n.style.left) || 0) })),
        books: [...r.querySelectorAll('[id^="book-"]')].map((b) => b.id.slice(5)),
      }));
    });
    const readingBooks = firstRows.flatMap((r) => r.books).slice(0, 7);
    equal(readingBooks.length, 7, 'seven reading books');
    ok(readingBooks.every((id) => id.startsWith('w-read-')), 'all 7 reading books stand first under Reading: ' + readingBooks.join(', '));
    ok(!readingBooks.includes('w-reread-done'), '100% read book is not in Reading');
    // Row 0 starts with Reading; Row 1 continues Reading without repeating the heading
    equal(firstRows[0].names[0]?.text, 'Reading', 'row 0 starts with Reading');
    ok(firstRows[1].books[0].startsWith('w-read-'), 'Reading wraps onto row 1: ' + JSON.stringify(firstRows));
    ok(!firstRows[1].names.some((n) => n.text === 'Reading'), 'wrapped row 1 does not repeat Reading: ' + JSON.stringify(firstRows[1].names));
    // Every heading across the shelf appears at most once and no two names on the same row overlap.
    const report = await p.evaluate(() => {
      const bad = [];
      const counts = {};
      for (const r of document.querySelectorAll('.st-row')) {
        if (!r.querySelector('[id^="book-"]')) continue;
        const ns = [...r.querySelectorAll('.st-group')].map((el) => ({ text: el.textContent.trim(), r: el.getBoundingClientRect() })).sort((a, b) => a.r.left - b.r.left);
        for (const n of ns) counts[n.text] = (counts[n.text] || 0) + 1;
        for (let i = 1; i < ns.length; i++) if (ns[i].r.left < ns[i - 1].r.right - 1) bad.push(`${ns[i - 1].text} overlaps ${ns[i].text}`);
      }
      for (const [k, v] of Object.entries(counts)) if (v > 1) bad.push(`${k} repeated ${v} times`);
      return { bad, counts };
    });
    equal(report.bad, [], 'Proof row labels: ' + JSON.stringify(report));
    equal(report.counts.Reading, 1, 'Reading stands once');
    await p.close();
  });

  await runner.check('Proof night at 1920x1080 shows Waiting and era headings once each even when they wrap onto a second row', async () => {
    const wide = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(wide, srv);
    const p = await wide.newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    try {
      await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { timeout: 45000 });
      await p.waitForSelector('.page.library .shelf [id^="book-"]');
      await p.evaluate(() => { window.AX.store.set('libSort', 'room'); window.AX.store.set('libShow', 'all'); });
      await p.reload({ waitUntil: 'load' });
      await p.waitForSelector('.page.library .shelf [id^="book-"]');
      await p.waitForFunction(() => document.querySelectorAll('.st-row').length >= 3);
      // Scroll through the whole shelf so every row renders its DOM and check heading uniqueness
      const report = await p.evaluate(async () => {
        const shelf = document.querySelector('.shelf');
        const seen = new Map();
        const step = Math.max(200, Math.floor(shelf.clientHeight * 0.6));
        for (let y = 0; y <= shelf.scrollHeight; y += step) {
          shelf.scrollTop = y;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          for (const row of document.querySelectorAll('.st-row')) {
            const idx = [...row.parentElement.children].indexOf(row);
            for (const g of row.querySelectorAll('.st-group')) {
              const name = g.textContent.trim();
              if (!seen.has(name)) seen.set(name, new Set());
              seen.get(name).add(idx);
            }
          }
        }
        return Object.fromEntries([...seen.entries()].map(([k, v]) => [k, v.size]));
      });
      ok(report.Reading === 1, `Reading expected once, got ${JSON.stringify(report)}`);
      ok(report.Waiting === 1, `Waiting expected once, got ${JSON.stringify(report)}`);
      for (const [heading, count] of Object.entries(report)) {
        equal(count, 1, `heading "${heading}" must appear once across rows, got ${count}: ${JSON.stringify(report)}`);
      }
    } finally {
      await wide.close();
    }
  });

  await runner.check('bookcase themes (Mordant and Zwischenraum) show each group heading once, over its first row, without overlap', async () => {
    for (const [theme, rowSel, nameSel] of [['mordant', '.m-row', '.m-name'], ['zwischenraum', '.st-row', '.st-group']]) {
      const p = await openTheme(theme);
      const report = await p.evaluate(([rowSel, nameSel]) => {
        const rows = [...document.querySelectorAll(rowSel)].filter((r) => r.querySelector('[id^="book-"]'));
        const bad = [];
        const counts = {};
        for (const [i, r] of rows.entries()) {
          const ns = [...r.querySelectorAll(nameSel)].map((el) => ({ text: el.textContent.trim(), r: el.getBoundingClientRect() })).sort((a, b) => a.r.left - b.r.left);
          for (const n of ns) counts[n.text] = (counts[n.text] || 0) + 1;
          for (let k = 1; k < ns.length; k++) if (ns[k].r.left < ns[k - 1].r.right - 1) bad.push(`${i}: ${ns[k - 1].text} overlaps ${ns[k].text}`);
        }
        for (const [k, v] of Object.entries(counts)) if (v > 1) bad.push(`${k} repeated ${v} times`);
        const firstIds = rows.flatMap((r) => [...r.querySelectorAll('[id^="book-"]')].map((b) => b.id.slice(5))).slice(0, 7);
        return { rowCount: rows.length, bad, counts, firstIds, row0: rows[0] ? [...rows[0].querySelectorAll(nameSel)].map((e) => e.textContent.trim()) : [], row1: rows[1] ? [...rows[1].querySelectorAll(nameSel)].map((e) => e.textContent.trim()) : [] };
      }, [rowSel, nameSel]);
      ok(report.rowCount >= 2, `${theme}: expected >= 2 rows, got ${report.rowCount}`);
      equal(report.bad, [], `${theme}: ${JSON.stringify(report)}`);
      ok(report.firstIds.every((id) => id.startsWith('w-read-')), `${theme}: all 7 reading books first: ${report.firstIds.join(', ')}`);
      ok(report.row0[0] === 'Reading', `${theme}: row 0 starts with Reading: ${JSON.stringify(report.row0)}`);
      equal(report.counts.Reading, 1, `${theme}: Reading must appear once: ${JSON.stringify(report)}`);
      await p.close();
    }
  });

  equal([...new Set(errors)], [], 'no page errors');
} catch (err) {
  console.log('FAIL ' + (err?.stack || err));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  if (runner.finish()) process.exitCode = 1;
}
