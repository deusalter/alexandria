#!/usr/bin/env node
// Library, By shelf: a shelf group never wraps into column 0 beneath another shelf's heading
// without a heading of its own (e.g. Waiting books must never stand straight under Reading
// when only Walden is being read). Checked in Proof (layGrid) and bookcase themes (plan).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-shelf-own-row-'));
const errors = [];

function seedBook(id, meta) {
  const bdir = path.join(dir, 'books', id);
  fs.mkdirSync(path.join(bdir, 'chapters'), { recursive: true });
  fs.writeFileSync(path.join(bdir, 'meta.json'), JSON.stringify({
    id,
    title: meta.title,
    author: meta.author || 'Henry David Thoreau',
    year: meta.year || 1854,
    status: meta.status || 'unread',
    progress: meta.progress ?? 0,
    lastOpened: meta.lastOpened || null,
    acquired: meta.acquired || '2026-01-01',
    heightMm: 210,
    spineMm: 28,
    chapters: [{ id: `${id}-01`, title: 'Chapter 1', file: 'chapters/01.md' }],
  }));
  fs.writeFileSync(path.join(bdir, 'chapters', '01.md'), '# Chapter 1\n\nI went to the woods.\n');
}

// 1 book being read (Walden) + 6 newest unread (Waiting) + 20 nineteenth-century unread (Before 1900)
// -> 27 books total, enough to span multiple rows on both grids (Proof) and bookcases (Mordant, Legenda).
seedBook('w-walden', {
  title: 'Walden',
  author: 'Henry David Thoreau',
  year: 1854,
  status: 'reading',
  progress: 0.32,
  lastOpened: '2026-06-20T10:00:00Z',
});
for (let i = 1; i <= 6; i++) {
  seedBook(`w-wait-${i}`, {
    title: `Waiting Treatise Number ${i}`,
    author: `Author ${i}`,
    year: 1920 + i,
    status: 'waiting',
    progress: 0,
    acquired: `2026-06-${String(20 - i).padStart(2, '0')}`,
  });
}
for (let i = 1; i <= 20; i++) {
  seedBook(`w-old-${i}`, {
    title: `Nineteenth Century Monograph ${i}`,
    author: `Scholar ${i}`,
    year: 1805 + i * 4,
    status: 'unread',
    progress: 0,
    acquired: `2026-03-${String(25 - i).padStart(2, '0')}`,
  });
}

let srv = null, browser = null;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();

  async function inspectRows(p, { theme, light, vp, uiSize = null }) {
    await p.setViewportSize(vp);
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`, { timeout: 45000 });
    await p.waitForSelector('.page.library .shelf [id^="book-"]');
    await p.evaluate(async (sz) => {
      window.AX.store.set('libSort', 'room', { immediate: true });
      window.AX.store.set('libShow', 'all', { immediate: true });
      if (sz) window.AX.store.set('type', { ...(window.AX.store.get('type', {}) || {}), size: sz }, { immediate: true });
      await window.AX.store.settled();
    }, uiSize);
    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('.page.library .shelf [id^="book-"]');
    await p.waitForFunction(() => Boolean(document.querySelector('.page.library .shelf')?._rows?.()?.p?.rows?.length >= 2));

    return p.evaluate(() => {
      const shelf = document.querySelector('.page.library .shelf');
      const plan = shelf._rows?.()?.p;
      const groupOf = (id) => {
        if (id === 'w-walden') return 'Reading';
        if (id.startsWith('w-wait-')) return 'Waiting';
        return 'Era';
      };
      const rows = (plan?.rows || []).map((r, ri) => ({
        ri,
        names: (r.names || []).map((n) => ({ name: n.name, x: Math.round(n.x) })),
        group: r.group || '',
        continued: Boolean(r.continued),
        books: (r.books || []).map((b) => ({ id: b.id, group: groupOf(b.id), x: Math.round(b.x) })),
      }));
      // Check invariant: whenever a row has no heading over its leftmost book, that book must belong
      // to the same shelf group as the heading directly above column 0.
      const violations = [];
      let col0Group = null;
      let col0Name = null;
      for (const r of rows) {
        if (!r.books.length) continue;
        const first = r.books[0];
        const ownHead = r.names.find((n) => Math.abs(n.x - first.x) <= 4);
        if (ownHead) {
          col0Group = first.group;
          col0Name = ownHead.name;
        } else if (col0Group && first.group !== col0Group) {
          violations.push(`row ${r.ri}: ${first.id} (${first.group}) stands at x=${first.x} under "${col0Name}" (${col0Group}) with no heading of its own`);
        }
      }
      return { rows, violations };
    });
  }

  await runner.check('Proof night 1920x1080 and 1280x800: Waiting never stands under Reading when only Walden is being read', async () => {
    for (const cfg of [
      { theme: 'proof', light: 'night', vp: { width: 1920, height: 1080 }, uiSize: 20 },
      { theme: 'proof', light: 'night', vp: { width: 1920, height: 1080 }, uiSize: 17 },
      { theme: 'proof', light: 'night', vp: { width: 1280, height: 800 }, uiSize: 17 },
    ]) {
      const ctx = await browser.newContext({ viewport: cfg.vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(20000);
      p.on('pageerror', (e) => errors.push(e.message));
      try {
        const res = await inspectRows(p, cfg);
        equal(res.violations, [], `Proof ${cfg.vp.width}x${cfg.vp.height} (${cfg.uiSize}px): ${JSON.stringify(res)}`);
        equal(res.rows[0].names[0]?.name, 'Reading', 'row 0 starts with Reading');
        const waitIds = res.rows[0].books.filter((b) => b.group === 'Waiting').map((b) => b.id);
        if (waitIds.length) {
          // When all of Waiting fits completely beside Reading on row 0 without wrapping, both short shelves share row 0
          // with both headings, and the wrapped era shelf starts on row 1.
          equal(waitIds.length, 6, 'if Waiting shares row 0, all 6 Waiting books must finish on row 0 without wrapping');
          ok(res.rows[0].names.some((n) => n.name === 'Waiting'), 'row 0 carries the Waiting heading beside Reading');
          ok(res.rows[1].names.length > 0 && res.rows[1].books.every((b) => b.group === 'Era'), 'row 1 starts the era shelf on its own row');
        } else {
          equal(res.rows[0].books.map((b) => b.id), ['w-walden'], 'row 0 holds only Reading when Waiting wraps');
          equal(res.rows[1].names[0]?.name, 'Waiting', 'row 1 starts Waiting on its own row with its heading');
          ok(res.rows[1].books.every((b) => b.group === 'Waiting'), 'row 1 holds Waiting books');
        }
      } finally {
        await ctx.close();
      }
    }
  });

  await runner.check('Bookcase themes (Mordant, Legenda): wrapped shelves begin on their own row rather than under Reading', async () => {
    for (const cfg of [
      { theme: 'mordant', light: 'day', vp: { width: 1280, height: 800 }, uiSize: 17 },
      { theme: 'legenda', light: 'night', vp: { width: 1280, height: 800 }, uiSize: 17 },
      { theme: 'mordant', light: 'day', vp: { width: 1920, height: 1080 }, uiSize: 20 },
    ]) {
      const ctx = await browser.newContext({ viewport: cfg.vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(20000);
      p.on('pageerror', (e) => errors.push(e.message));
      try {
        const res = await inspectRows(p, cfg);
        equal(res.violations, [], `${cfg.theme} ${cfg.vp.width}x${cfg.vp.height}: ${JSON.stringify(res)}`);
        equal(res.rows[0].names[0]?.name, 'Reading', `${cfg.theme}: row 0 starts with Reading`);
      } finally {
        await ctx.close();
      }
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
