#!/usr/bin/env node
// Facing pages: the next chapter begins on the very next page, left or right. A made-up book with chapters of one line,
// one page and several pages is turned through. No page is shown twice or left out, no opening is half empty before the
// last one, turning back and jumping show the same openings, and the other page of an opening can be chosen from.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, waitInPage } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-facing-'));
let srv = null, browser = null;

// So many paragraphs each; 0 is one short line.
const SIZES = [12, 0, 4, 9, 0, 0, 13, 5, 40, 4, 0, 8];
const WORDS = 'the harbour bell sounded twice before the morning tide turned across the breakwater and the lanterns along the quay still burned pale against the grey mist'.split(' ');
const body = (n, c) => (n === 0
  ? [`C${c}P1 Only this line.`]
  : Array.from({ length: n }, (_, i) => `C${c}P${i + 1} ${Array.from({ length: 45 + ((i + c) * 7) % 20 }, (_, j) => WORDS[(i * 3 + j + c) % WORDS.length]).join(' ')}.`));

// What is done with a page by hand, and what is read off it.
function hands(page) {
  // What stands on the left page and on the right: the names of the paragraphs, as they begin.
  const look = () => page.evaluate(() => {
    const f = window.AX.state.page.flow, g = f.geo, sides = [[], []];
    const cut = f.active.col.getBoundingClientRect().left + g.measure + g.fold / 2;
    for (const pg of document.querySelectorAll('.page-run .book.turned:not(.off):not(.measured)')) {
      const c = pg.querySelector('.column').getBoundingClientRect(), half = pg.dataset.half;
      for (const el of pg.querySelectorAll('.column > .blk')) for (const r of el.getClientRects()) {
        if (!r.width || r.left < c.left - 9 || r.left >= c.right - 9) continue;
        const i = r.left > cut ? 1 : 0;
        if (half && (half === 'left') !== (i === 0)) continue;
        const name = el.textContent.replaceAll('­', '').match(/C\d+P\d+/)?.[0] || `${el.dataset.block}+`;
        if (!sides[i].includes(name)) sides[i].push(name);
      }
    }
    return { left: sides[0], right: sides[1], active: f.active.id, activeFirst: document.querySelector('.book.turned.spread') === f.active.page, folios: [...document.querySelectorAll('.leaf-bed > .leaf-folio .folio-num')].map((e) => e.textContent).filter(Boolean).map(Number) };
  });
  const same = (a, b) => a.left.join() === b.left.join() && a.right.join() === b.right.join();
  const rest = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 250))));
  const turn = async (d) => {
    const before = await look();
    await page.keyboard.press(d > 0 ? 'ArrowRight' : 'ArrowLeft');
    for (let i = 0; i < 40; i++) { await rest(); const now = await look(); if (!same(now, before)) return now; }
    return before;
  };
  const go = async (id) => {
    await page.evaluate((to) => window.AX.go(`#reader/${to}`), id);
    await waitInPage(page, (to) => window.AX.state.page.flow.active?.id === to, id);
    await rest(); await rest();
    return look();
  };

  return { look, same, rest, turn, go };
}

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`, headers = { 'X-Alexandria-Token': srv.token };
  const { work } = await importEpubApi(base, createSampleEpub({ title: 'Twelve Voices', author: 'Ada Wick', chapters: SIZES.map((n, i) => ({ title: `Voice ${i + 1}`, body: body(n, i + 1) })) }), 'voices.epub', srv.token);
  const res = await (await fetch(`${base}/api/works/${work.id}/texts?include=blocks`, { headers })).json();
  const chapters = res.texts || res;
  const every = SIZES.flatMap((n, i) => Array.from({ length: n || 1 }, (_, j) => `C${i + 1}P${j + 1}`));

  browser = await launchBrowser();

  for (const [theme, light, viewport] of [['mordant', 'day', { width: 1280, height: 800 }], ['proof', 'night', { width: 1920, height: 1080 }]]) {
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    const where = `${viewport.width}x${viewport.height} ${theme} ${light}`;

    const { look, same, rest, turn, go } = hands(page);

    await page.goto(`${base}/ui/index.html?fresh&nohint&nav=left&theme=${theme}&light=${light}#reader/${chapters[0].id}`);
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.book.turned.spread').count()) { await page.keyboard.press('p'); await page.waitForSelector('.book.turned.spread .blk'); }
    await rest(); await rest();

    const seen = [await look()];
    await runner.check(`${where}: every page once, and the next chapter on the very next page`, async () => {
      for (let i = 0; i < 80; i++) {
        const now = await turn(1);
        if (same(now, seen.at(-1))) break;
        seen.push(now);
      }
      const order = seen.flatMap((o) => [...o.left, ...o.right]).filter((n, i, all) => all[i - 1] !== n);
      assert.deepEqual(order, every, 'each paragraph comes once, in its order');
      for (const [i, o] of seen.slice(0, -1).entries()) assert.ok(o.left.length && o.right.length, `opening ${i} has words on both pages: ${JSON.stringify(o)}`);
      for (const [i, o] of seen.entries()) assert.equal(o.activeFirst, true, `opening ${i}: active chapter stays first in DOM order`);
      assert.ok(seen.some((o) => o.left.length && o.right.length && o.left[0].split('P')[0] !== o.right[0].split('P')[0]), 'an opening holds two chapters');
      const numbers = seen.flatMap((o) => o.folios);
      assert.deepEqual(numbers, numbers.map((_, i) => numbers[0] + i), 'the page numbers go on without a gap');
    });

    await runner.check(`${where}: turning back shows the openings you came from`, async () => {
      for (let i = seen.length - 2; i >= 0; i--) {
        const now = await turn(-1);
        assert.ok(same(now, seen[i]), `opening ${i}: ${JSON.stringify(now)} for ${JSON.stringify(seen[i])}`);
      }
    });

    await runner.check(`${where}: a jump shows the opening the chapter begins in`, async () => {
      for (const n of [6, 3, 12, 2, 9, 5, 1]) {
        const now = await go(chapters[n - 1].id);
        const want = seen.find((o) => [...o.left, ...o.right].includes(`C${n}P1`));
        assert.ok(same(now, want), `chapter ${n}: ${JSON.stringify(now)} for ${JSON.stringify(want)}`);
        const listed = await page.evaluate((id) => window.AX.state.page.flow.active.bookPages.chapterLabel(id), chapters[n - 1].id);
        const printed = now.folios[now.left.includes(`C${n}P1`) ? 0 : 1];
        assert.equal(Number(listed.replaceAll(',', '')), printed, `chapter ${n}: Contents names the page it begins on`);
      }
    });

    await runner.check(`${where}: the other page is read when you touch it, nothing moves, and what is chosen stays on it`, async () => {
      const before = await go(chapters[4].id);
      assert.deepEqual([before.left, before.right], [['C5P1'], ['C6P1']]);
      const other = page.locator('.book.partner:not(.off) .column > .blk').last();
      await other.dblclick({ position: { x: 40, y: 10 } });
      await waitInPage(page, (id) => window.AX.state.page.flow.active.id === id, chapters[5].id);
      assert.ok(same(await look(), before), 'the opening did not move');
      assert.match(await page.evaluate(() => String(getSelection())), /C6P1/);
      await page.keyboard.press('Escape');
      const from = await page.locator('.book.partner:not(.off) .column > .blk').first().boundingBox();
      const to = await page.locator('.book.reading-now .column > .blk').first().boundingBox();
      await page.mouse.move(from.x + 5, from.y + 8); await page.mouse.down(); await page.mouse.move(to.x + to.width - 20, to.y + 8, { steps: 8 }); await page.mouse.up();
      const chosen = await page.evaluate(() => String(getSelection()));
      assert.ok(!(chosen.includes('C5P1') && chosen.includes('C6P1')), `one selection never runs over two chapters: ${chosen}`);
      await page.keyboard.press('Escape');
    });

    await runner.check(`${where}: scrolled reading has no empty column and no second page laid over`, async () => {
      await page.keyboard.press('p');
      await page.waitForSelector('.book.scrolled .blk');
      await rest();
      assert.equal(await page.locator('.column > .lead, .book.partner').count(), 0);
    });
    await ctx.close();
  }
  // A chapter so long that it is laid out a piece at a time, begun on a right page: the empty column before it belongs to
  // the chapter, not to its first piece. One such chapter ends on a right page, one on a left.
  for (const long of [650, 645]) {
    const sizes = [1, long, 2], title = `Long ${long}`;
    const { work: book } = await importEpubApi(base, createSampleEpub({ title, author: 'Ada Wick', chapters: sizes.map((n, i) => ({ title: `Stretch ${i + 1}`, body: body(n, i + 1) })) }), `long-${long}.epub`, srv.token);
    const got = await (await fetch(`${base}/api/works/${book.id}/texts?include=blocks`, { headers })).json();
    const parts = got.texts || got;
    const all = sizes.flatMap((n, i) => Array.from({ length: n || 1 }, (_, j) => `C${i + 1}P${j + 1}`));
    const middle = parts[1].blocks.find((b) => b.text.replaceAll('\u00ad', '').startsWith('C2P300 ')).id;
    const open = async (to) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
      const page = await ctx.newPage();
      page.setDefaultTimeout(60000);
      page.on('pageerror', (e) => errors.push(e.message));
      // Facing pages are already on when the place is opened, as they are for somebody who reads so.
      await page.goto(`${base}/ui/index.html?fresh&nohint&nav=left&theme=mordant&light=day#reader/${parts[0].id}`);
      await page.waitForSelector('.book .blk');
      if (!await page.locator('.book.turned.spread').count()) { await page.keyboard.press('p'); await page.waitForSelector('.book.turned.spread .blk'); }
      if (to !== parts[0].id) {
        await page.goto(`${base}/ui/index.html?nohint&nav=left&theme=mordant&light=day#reader/${to}`);
        await page.waitForSelector('.book.turned.spread .blk');
      }
      const h = hands(page);
      const whole = () => waitInPage(page, () => { const P = window.AX.state.page.flow.active; return !P._chunked || Boolean(P._chunksComplete); });
      await h.rest(); await whole(); await h.rest();
      return { ctx, page, whole, ...h };
    };
    // Straight to the middle, before any of the chapter has been laid out: asked first of one book, last of the other.
    const jump = async () => {
      const at = await open(`${parts[1].id}?at=${middle}`);
      const shown = await at.look();
      await at.ctx.close();
      return shown;
    };
    const early = long === 645 ? await jump() : null;

    const at = await open(parts[0].id);
    const seen = [await at.look()];
    await runner.check(`${long} paragraphs: every page once, across every piece`, async () => {
      for (let i = 0; i < 120; i++) {
        await at.whole();
        const now = await at.turn(1);
        if (at.same(now, seen.at(-1))) break;
        seen.push(now);
      }
      assert.deepEqual([seen[0].left, seen[0].right[0]], [['C1P1'], 'C2P1'], 'the long chapter begins on a right page');
      const order = seen.flatMap((o) => [...o.left, ...o.right]).filter((n, i, a) => !n.endsWith('+') && a[i - 1] !== n);
      assert.deepEqual(order, all, 'each paragraph comes once, in its order');
      const numbers = seen.flatMap((o) => o.folios);
      assert.deepEqual(numbers, numbers.map((_, i) => 1 + i), 'the page numbers go on without a gap');
    });
    const holding = (name) => seen.findLast((o) => [...o.left, ...o.right].includes(name));
    await runner.check(`${long} paragraphs: turning back across every piece shows the same openings`, async () => {
      for (let i = seen.length - 2; i >= 0; i--) {
        await at.whole();
        const now = await at.turn(-1);
        assert.ok(at.same(now, seen[i]), `opening ${i}: ${JSON.stringify(now)} for ${JSON.stringify(seen[i])}`);
        assert.deepEqual(now.folios, seen[i].folios, `opening ${i}: its page numbers`);
      }
    });
    await runner.check(`${long} paragraphs: a paragraph of a later piece is given the page it begins on`, async () => {
      await at.go(parts[1].id); await at.whole(); await at.rest();
      // Asked from the chapter's beginning, of the paragraphs at the head of the second and third pieces, which are not on the page.
      const asked = await at.page.evaluate(() => { const P = window.AX.state.page.flow.active; return P._chunks.slice(1, 3).map((c) => { const b = P.chapter.blocks[c.start]; return [b.text.replaceAll('\u00ad', '').match(/C\d+P\d+/)[0], Number(P.bookPages.placeLabel({ textId: P.id, block: b.id }).replaceAll(',', ''))]; }); });
      assert.ok(asked.length, 'the chapter is in pieces');
      for (const [name, said] of asked) {
        const o = seen.find((x) => [...x.left, ...x.right].includes(name));
        assert.equal(said, o.folios[o.left.includes(name) ? 0 : 1], `${name}: said ${said}, stands on ${o.folios} (${o.left.includes(name) ? 'left' : 'right'}, first on it: ${o.left[0]} | ${o.right[0]}); asked ${JSON.stringify(asked)}`);
      }
    });
    await runner.check(`${long} paragraphs: End shows the chapter's last words`, async () => {
      await at.go(parts[1].id); await at.whole();
      await at.page.keyboard.press('End'); await at.rest(); await at.rest();
      const now = await at.look(), want = holding(`C2P${long}`);
      assert.ok(at.same(now, want), `${JSON.stringify(now)} for ${JSON.stringify(want)}`);
      assert.deepEqual(now.folios, want.folios);
    });
    await at.ctx.close();

    await runner.check(`${long} paragraphs: a jump into the middle straight after opening`, async () => {
      const now = early || await jump(), want = holding('C2P300');
      assert.ok(now.folios.length === 2 && now.folios[0] % 2 === 1 && now.folios[1] === now.folios[0] + 1, `its page numbers: ${now.folios}`);
      assert.deepEqual(now.folios, want.folios, 'the numbers that reading from the front gives');
      assert.ok([...now.left, ...now.right].includes('C2P300'), JSON.stringify(now));
    });
  }
  await runner.check('no errors on the page', async () => assert.deepEqual(errors, []));
} finally {
  await browser?.close().catch(() => {});
  await srv?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
