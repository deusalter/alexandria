#!/usr/bin/env node
// UI test for margin polish (4a-4d):
// - 4a: Explain in facing pages stands in the outer margin (>= 340px) or over the facing page (< 340px), never over the paragraph or page being read.
// - 4b: While a leaf stands in a margin, resting notes/glosses step aside (shift below above foot or fade aside) and return on close.
// - 4c: Resting notes in scrolled reading end strictly above .read-foot.
// - 4d: Peeking left bar in Full mode never overlaps .read-foot or .read-thread.
// Uses mocked / stand-in agents only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-margin-polish-'));
let srv = null;
let browser = null;

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const body = Array.from({ length: 16 }, (_, i) =>
    `Paragraph ${i + 1}: The harbour bell sounded twice before the morning tide turned across the stone breakwater, and the lanterns along the western quay still burned pale against the grey salt mist while the pilot waited at the outer bar.`,
  );
  const { work } = await importEpubApi(
    base,
    createSampleEpub({ title: 'The Northern Watch', author: 'H. Vance', chapters: [{ title: 'Chapter One', body }] }),
    'northern-watch.epub',
    srv.token,
  );
  const textsRes = await (await fetch(`${base}/api/works/${work.id}/texts?include=blocks`, { headers })).json();
  const chData = (textsRes.texts || textsRes)[0];
  const textId = chData.id;
  const blkIds = (chData?.blocks || []).filter((b) => b.kind === 'p').map((b) => b.id);
  assert.ok(blkIds.length >= 6, `Expected >= 6 paragraph blocks, got ${blkIds.length}`);

  // Seed 4 notes and 2 earlier questions so both margins are populated.
  for (let i = 0; i < 4; i++) {
    const blkId = blkIds[i];
    const start = body[i].indexOf('harbour bell');
    const aRes = await fetch(`${base}/api/annotations`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'note',
        textId,
        block: blkId,
        start,
        end: start + 'harbour bell'.length,
        quote: 'harbour bell',
        note: `Margin note ${i + 1}: slack water signal before the ebb current turns.`,
        date: '2026-12-28',
      }),
    });
    assert.ok(aRes.ok, `POST /api/annotations failed: ${aRes.status}`);
  }
  for (let i = 0; i < 2; i++) {
    const id = `s-800${i + 1}`;
    fs.writeFileSync(path.join(root, 'summons', `${id}.json`), JSON.stringify({
      id,
      agent: 'claude',
      date: '2026-12-28',
      anchor: { workId: work.id, textId, block: blkIds[i], quote: 'stone breakwater', chosen: true },
      prompt: `Earlier question ${i + 1} about the breakwater?`,
      response: [`Earlier answer ${i + 1}: the breakwater shields anchored boats during autumn gales.`],
      turns: [
        { id: 't-1', by: 'you', text: `Earlier question ${i + 1} about the breakwater?`, status: 'done' },
        { id: 't-2', by: 'claude', text: `Earlier answer ${i + 1}: the breakwater shields anchored boats during autumn gales.`, status: 'done' },
      ],
      followups: [],
      residue: { gloss: `Breakwater shields anchored boats (${i + 1}).`, crossrefs: [], memory: [] },
    }, null, 2));
  }
  await fetch(`${base}/api/summon`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' });

  const mockAgents = [
    { id: 'claude', installed: true, signedIn: true, version: '2.1.4', models: [{ id: 'sonnet', label: 'Sonnet' }] },
  ];
  const briefAns = 'The double stroke announces slack water just before the ebb tide begins running past the breakwater.';
  const moreAns = Array.from({ length: 10 }, (_, i) =>
    `Detail ${i + 1}: Pilots along the western quay waited for slack water because cross-currents rise quickly once the outer bar clears.`,
  ).join('\n\n');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));
  await page.route('**/api/summon', (r) => {
    const b = r.request().postDataJSON();
    const isMore = b.explain?.depth === 'more';
    const text = isMore ? moreAns : briefAns;
    const id = b.threadId || 's-8101';
    const turn = { id: isMore ? 't-more' : 't-brief', by: 'claude', depth: isMore ? 'more' : 'brief', text, status: 'done' };
    const thread = {
      id,
      kind: b.explain ? 'explain' : undefined,
      agent: 'claude',
      anchor: b.anchor,
      explain: b.explain,
      turns: [
        { id: 't-q', by: 'you', depth: 'brief', text: b.prompt || 'Explain this passage', status: 'done' },
        ...(isMore ? [{ id: 't-brief', by: 'claude', depth: 'brief', text: briefAns, status: 'done' }] : []),
        turn,
      ],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId: id, turnId: turn.id, agent: 'claude' })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn })}\n\n`,
    ].join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  const selectInBlock = (idx) => page.evaluate((idx) => {
    const p = document.querySelectorAll('.book [data-block]')[idx];
    const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let n = null;
    while (w.nextNode()) if (w.currentNode.length > 20 && !w.currentNode.parentElement.closest('.pn')) { n = w.currentNode; break; }
    if (!n) return null;
    const r = document.createRange();
    r.setStart(n, 0); r.setEnd(n, Math.min(34, n.length));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const br = r.getClientRects()[0] || r.getBoundingClientRect();
    return br ? { left: br.left, right: br.right, top: br.top, bottom: br.bottom } : null;
  }, idx);

  await runner.check('4a & 4b: Proof night facing pages — Explain stands on facing page at 1920 (<340px margin) and in outer margin at 2560 (>=340px), where resting notes step aside and return on close', async () => {
    const measureExplain = (selRect) => page.evaluate((sel) => {
      const leaf = document.querySelector('.ex-leaf');
      const lr = leaf.getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      const words = [...document.querySelectorAll('.book .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < col.right - 1 && r.top >= col.top && r.bottom <= col.bottom);
      const ownOnRight = Boolean(sel && (sel.left + sel.right) / 2 >= mid);
      const ownWords = words.filter((r) => ((r.left + r.right) / 2 >= mid) === ownOnRight);
      const coversWords = words.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      const coversOwnPage = ownWords.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      const coversSentence = Boolean(sel && lr.left < sel.right - 1 && lr.right > sel.left + 1 && lr.top < sel.bottom - 1 && lr.bottom > sel.top + 1);
      const marginItems = [...document.querySelectorAll('.book .margin > :is(.note, .gloss, .fnote, .ex-sign)')].filter((el) => !el.hidden);
      const visibleOverlaps = marginItems.filter((el) => {
        const cs = getComputedStyle(el);
        if (parseFloat(cs.opacity) < 0.05 || cs.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1;
      }).length;
      const stepped = marginItems.filter((el) => el.classList.contains('leaf-aside') || el.classList.contains('leaf-shifted')).length;
      const body = leaf.querySelector('.lf-body');
      return {
        side: leaf.dataset.side,
        width: Math.round(lr.width),
        leafX: [Math.round(lr.left), Math.round(lr.right)],
        selX: sel ? [Math.round(sel.left), Math.round(sel.right)] : null,
        mid: Math.round(mid),
        ownOnRight,
        coversWords,
        coversOwnPage,
        coversSentence,
        aboveFoot: !foot || foot.height <= 0 || lr.bottom <= foot.top + 1,
        visibleOverlaps,
        stepped,
        scrolls: body.scrollHeight > body.clientHeight + 10,
      };
    }, selRect);

    // 1920x1080 facing pages (outer margin < 340px): Explain stands at readable width (340-420px) on the facing page, never over the page being read.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night&nav=left#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.book.turned').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.book.turned .blk');
    }
    await page.waitForSelector('.book .margin.left > .note, .book .margin.left > .gloss');
    const sel1920 = await selectInBlock(1);
    assert.ok(sel1920, 'selected words in block 1 at 1920');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.ex-leaf .ex-turn p');
    await page.click('.ex-leaf .ex-more');
    await page.waitForSelector('.ex-leaf .ex-turn[data-depth="more"] p');

    const info1920 = await measureExplain(sel1920);
    assert.ok(['facing', 'clear'].includes(info1920.side), `1920 facing Explain (<340px margin) must stand on facing page: ${JSON.stringify(info1920)}`);
    assert.ok(info1920.width >= 336 && info1920.width <= 424, `1920 facing Explain must stay 340-420px wide: ${JSON.stringify(info1920)}`);
    assert.equal(info1920.coversSentence, false, `1920 facing Explain must never cover its sentence: ${JSON.stringify(info1920)}`);
    assert.equal(info1920.coversOwnPage, false, `1920 facing Explain must cover zero words on the page being read: ${JSON.stringify(info1920)}`);
    assert.equal(info1920.aboveFoot, true, `Explain must stay above .read-foot: ${JSON.stringify(info1920)}`);
    assert.equal(info1920.visibleOverlaps, 0, `No resting margin item may visibly lie under the leaf: ${JSON.stringify(info1920)}`);
    assert.equal(info1920.scrolls, true, `Long More explanation must scroll inside .lf-body: ${JSON.stringify(info1920)}`);

    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });

    // 2560x1080 facing pages (outer margin >= 340px): Explain stands in the outer margin off both pages, and resting notes/glosses there step aside and return on close.
    await page.setViewportSize({ width: 2560, height: 1080 });
    await page.waitForSelector('.book.turned .margin.left > .note, .book.turned .margin.left > .gloss');
    const sel2560 = await selectInBlock(1);
    assert.ok(sel2560, 'selected words in block 1 at 2560');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.ex-leaf .ex-turn p');
    if (await page.locator('.ex-leaf .ex-more:not(.ex-again)').count()) {
      await page.click('.ex-leaf .ex-more:not(.ex-again)');
      await page.waitForSelector('.ex-leaf .ex-turn[data-depth="more"] p');
    }

    const info2560 = await measureExplain(sel2560);
    assert.equal(info2560.side, 'margin', `2560x1080 facing Explain (>=340px margin) must stand in outer margin: ${JSON.stringify(info2560)}`);
    assert.ok(info2560.width >= 336 && info2560.width <= 424, `Outer margin Explain must stay 340-420px wide: ${JSON.stringify(info2560)}`);
    assert.equal(info2560.coversWords, false, `Outer margin Explain must cover zero words: ${JSON.stringify(info2560)}`);
    assert.equal(info2560.aboveFoot, true, `Outer margin Explain must stay above .read-foot: ${JSON.stringify(info2560)}`);
    assert.equal(info2560.visibleOverlaps, 0, `No resting margin note/gloss may visibly lie under the margin leaf: ${JSON.stringify(info2560)}`);
    assert.ok(info2560.stepped > 0, `Resting items in that margin must step aside: ${JSON.stringify(info2560)}`);

    // Closing restores all resting margin items cleanly.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });
    const leftStuck = await page.evaluate(() => document.querySelectorAll('.book .margin > :is(.leaf-aside, .leaf-shifted)').length);
    assert.equal(leftStuck, 0, 'Closing the leaf must restore all stepped-aside margin items');
  });

  await runner.check('4a: Mordant day 1280x800 facing pages — Explain falls back to the facing page, never covering the left page being read', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.book.turned').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.book.turned .blk');
    }
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
    // Select words on the left page of the full 1280x800 spread.
    const picked = await page.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      for (const b of document.querySelectorAll('.book [data-block]')) {
        const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        while (w.nextNode()) {
          const n = w.currentNode;
          if (n.length < 30 || n.parentElement.closest('.pn')) continue;
          const r = document.createRange();
          r.setStart(n, 0); r.setEnd(n, 24);
          const br = r.getBoundingClientRect();
          if (br.width > 20 && br.left >= col.left && br.right < mid - 8 && br.top >= col.top && br.bottom <= col.bottom) {
            const s = getSelection(); s.removeAllRanges(); s.addRange(r);
            return true;
          }
        }
      }
      return false;
    });
    assert.equal(picked, true, 'Must select words on left page at 1280x800');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.ex-leaf .ex-turn p');
    const info = await page.evaluate(() => {
      const leaf = document.querySelector('.ex-leaf');
      const lr = leaf.getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const leftWords = [...document.querySelectorAll('.book .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((r) => r.width > 8 && r.height > 8 && r.right > col.left + 1 && r.left < mid - 1 && r.top >= col.top && r.bottom <= col.bottom);
      const coversLeft = leftWords.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
      return { side: leaf.dataset.side, width: Math.round(lr.width), coversLeft, left: Math.round(lr.left), mid: Math.round(mid) };
    });
    assert.ok(['facing', 'clear'].includes(info.side), `1280x800 Explain must land on facing page or its free space: ${JSON.stringify(info)}`);
    assert.ok(info.left >= info.mid - 2, `1280x800 Explain must stay on the facing page: ${JSON.stringify(info)}`);
    assert.ok(info.width >= 240, `Facing-page Explain must stay readable (>= 240px): ${JSON.stringify(info)}`);
    assert.equal(info.coversLeft, false, `Facing-page Explain must never cover left page being read: ${JSON.stringify(info)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });
  });

  await runner.check('4c & 4d: Scrolled reading notes end above .read-foot; floating bar in Full mode leaves .read-foot and .read-thread still, and docked bar clears them', async () => {
    for (const [theme, light, width, height, nav] of [
      ['proof', 'night', 1920, 1080, 'left'],
      ['mordant', 'day', 1280, 800, 'top'],
      ['legenda', 'night', 1280, 800, 'left'],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/ui/index.html?fresh&theme=${theme}&light=${light}&nav=${nav}#reader/${textId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book .blk');
      if (await page.locator('.book.turned').count()) {
        await page.keyboard.press('p');
        await page.waitForSelector('.book.scrolled .blk');
      }
      // Scroll to the very bottom of the chapter so lowest resting notes are checked against .read-foot.
      await page.evaluate(() => {
        const run = document.querySelector('.page-run');
        run.scrollTop = run.scrollHeight;
      });
      await page.waitForTimeout(100);
      const scrolledInfo = await page.evaluate(() => {
        const run = document.querySelector('.page-run').getBoundingClientRect();
        const foot = document.querySelector('.read-foot').getBoundingClientRect();
        const notes = [...document.querySelectorAll('.book .margin > :is(.note, .gloss)')]
          .filter((el) => !el.hidden)
          .map((el) => el.getBoundingClientRect());
        const lowestVisibleBottom = notes.reduce((m, r) => Math.max(m, Math.min(r.bottom, run.bottom)), 0);
        const lowestUnclippedBottom = notes.reduce((m, r) => Math.max(m, r.bottom), 0);
        return {
          runBottom: Math.round(run.bottom),
          footTop: Math.round(foot.top),
          lowestVisibleBottom: Math.round(lowestVisibleBottom),
          lowestUnclippedBottom: Math.round(lowestUnclippedBottom),
        };
      });
      assert.ok(scrolledInfo.runBottom <= scrolledInfo.footTop - 4, `${theme} ${width}: .page-run must end above .read-foot: ${JSON.stringify(scrolledInfo)}`);
      assert.ok(scrolledInfo.lowestUnclippedBottom <= scrolledInfo.footTop - 4, `${theme} ${width}: scrolled resting notes at chapter end must end above .read-foot: ${JSON.stringify(scrolledInfo)}`);

      if (nav === 'left') {
        const readBoxes = () => page.evaluate(() => {
          const box = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return {
              left: Math.round(r.left),
              top: Math.round(r.top),
              right: Math.round(r.right),
              bottom: Math.round(r.bottom),
              width: Math.round(r.width),
              height: Math.round(r.height),
            };
          };
          return {
            head: box(document.getElementById('head')),
            foot: box(document.querySelector('.read-foot')),
            thread: box(document.querySelector('.read-thread')),
          };
        });

        // Enter Full mode and float the left bar via edge hover (real rail.js peek): a floating bar changes nothing on the page (full box unchanged for .read-foot and .read-thread).
        await page.keyboard.press('Shift+F');
        await page.waitForFunction(() => document.documentElement.classList.contains('reader-full'));
        try {
          await page.mouse.move(500, 300);
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          const beforePeek = await readBoxes();
          await page.mouse.move(4, 300);
          await page.waitForFunction(() => {
            const h = document.getElementById('head');
            return document.documentElement.dataset.railPeek === 'true'
              && Boolean(h && getComputedStyle(h).visibility !== 'hidden' && h.getBoundingClientRect().left >= -1 && h.getBoundingClientRect().right > 100);
          }, undefined, { timeout: 6000 });
          const peekInfo = await readBoxes();
          assert.ok(peekInfo.head.right > 0, `${theme} ${width} Full peek: #head must float into view: ${JSON.stringify(peekInfo)}`);
          assert.deepEqual(peekInfo.foot, beforePeek.foot, `${theme} ${width} Full peek: .read-foot box must stay unchanged`);
          if (beforePeek.thread !== null) {
            assert.deepEqual(peekInfo.thread, beforePeek.thread, `${theme} ${width} Full peek: .read-thread box must stay unchanged`);
          }
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => !document.documentElement.dataset.railPeek, undefined, { timeout: 4000 });
        } finally {
          if (await page.evaluate(() => document.documentElement.classList.contains('reader-full'))) {
            await page.keyboard.press('Shift+F');
            await page.waitForFunction(() => !document.documentElement.classList.contains('reader-full'), undefined, { timeout: 4000 }).catch(() => {});
          }
        }

        // When the bar is docked in scrolled reading, #head stands beside .read-foot and .read-thread without overlapping them.
        await page.keyboard.press('Control+\\');
        await page.waitForFunction(() => {
          const h = document.getElementById('head');
          return document.documentElement.dataset.railFolded !== 'true' && Boolean(h && h.getBoundingClientRect().left >= -1);
        }, undefined, { timeout: 4000 });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const dockedInfo = await readBoxes();
        assert.ok(dockedInfo.head.right <= dockedInfo.foot.left + 1, `${theme} ${width} Docked: #head must stand clear of .read-foot: ${JSON.stringify(dockedInfo)}`);
        if (dockedInfo.thread !== null) {
          assert.ok(dockedInfo.head.right <= dockedInfo.thread.left + 1, `${theme} ${width} Docked: #head must stand clear of .read-thread: ${JSON.stringify(dockedInfo)}`);
        }
        await page.keyboard.press('Control+\\');
        await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', undefined, { timeout: 4000 });
      }
    }
  });

  await runner.check('Focused margin note written while Explain stands stays visible and clear of the Explain leaf', async () => {
    for (const [theme, light] of [['proof', 'night'], ['legenda', 'night']]) {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(`${base}/ui/index.html?fresh&theme=${theme}&light=${light}#reader/${textId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book .blk');
      if (!await page.locator('.book.turned').count()) {
        await page.keyboard.press('p');
        await page.waitForSelector('.book.turned .blk');
      }
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);

      // Find two distinct visible blocks on the left page of the spread.
      const blocks = await page.evaluate(() => {
        const col = document.querySelector('.book .column').getBoundingClientRect();
        const mid = col.left + col.width / 2;
        return [...document.querySelectorAll('.book [data-block]')]
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return r.width > 40 && r.height > 20 && r.left >= col.left - 2 && r.right < mid - 4 && r.top >= col.top && r.bottom <= col.bottom;
          })
          .map((b) => b.dataset.block);
      });
      assert.ok(blocks.length >= 2, `${theme}: need >=2 visible left-page blocks: ${JSON.stringify(blocks)}`);

      const selectBlock = (blockId, offset = 0) => page.evaluate(([id, off]) => {
        const b = document.querySelector(`[data-block="${id}"]`);
        const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        while (w.nextNode()) {
          const n = w.currentNode;
          if (n.length >= off + 18 && !n.parentElement.closest('.pn')) {
            const r = document.createRange();
            r.setStart(n, off); r.setEnd(n, off + 16);
            const s = getSelection(); s.removeAllRanges(); s.addRange(r);
            return true;
          }
        }
        return false;
      }, [blockId, offset]);

      assert.equal(await selectBlock(blocks[0], 0), true, `${theme}: select first block`);
      await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
      await page.click('.selbar button:text-is("Explain")');
      await page.waitForSelector('.ex-leaf .ex-turn p');

      // Select words in the second block and click Note in .selbar with the mouse while Explain stands.
      assert.equal(await selectBlock(blocks[1], 6), true, `${theme}: select second block`);
      await page.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
      const noteBtnBox = await page.locator('.selbar button:text-is("Note")').boundingBox();
      await page.mouse.click(noteBtnBox.x + noteBtnBox.width / 2, noteBtnBox.y + noteBtnBox.height / 2);
      await page.waitForFunction(() => document.activeElement?.matches('.book .margin .note .nt'));
      await page.keyboard.type('Visible while Explain stands.');
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

      const state = await page.evaluate(() => {
        const nt = document.activeElement;
        const note = nt?.closest('.note');
        const leaf = document.querySelector('.ex-leaf:not([hidden])');
        const nr = note?.getBoundingClientRect();
        const lr = leaf?.getBoundingClientRect();
        const overlaps = Boolean(nr && lr && nr.left < lr.right - 1 && nr.right > lr.left + 1 && nr.top < lr.bottom - 1 && nr.bottom > lr.top + 1);
        return {
          text: nt?.innerText?.trim() || '',
          opacity: note ? parseFloat(getComputedStyle(note).opacity) : 0,
          hasAside: Boolean(note?.classList.contains('leaf-aside')),
          leafOpen: Boolean(leaf),
          overlaps,
          nr: nr ? { l: Math.round(nr.left), t: Math.round(nr.top), r: Math.round(nr.right), b: Math.round(nr.bottom) } : null,
          lr: lr ? { l: Math.round(lr.left), t: Math.round(lr.top), r: Math.round(lr.right), b: Math.round(lr.bottom) } : null,
        };
      });
      assert.equal(state.text, 'Visible while Explain stands.', `${theme}: note has typed text: ${JSON.stringify(state)}`);
      assert.equal(state.hasAside, false, `${theme}: focused note must never get leaf-aside: ${JSON.stringify(state)}`);
      assert.equal(state.opacity, 1, `${theme}: focused note must remain fully visible (opacity 1): ${JSON.stringify(state)}`);
      assert.equal(state.overlaps, false, `${theme}: Explain leaf must move clear of focused note: ${JSON.stringify(state)}`);

      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      if (await page.locator('.ex-leaf').count()) {
        await page.keyboard.press('Escape');
        await page.waitForSelector('.ex-leaf', { state: 'detached' });
      }
    }
  });

  await runner.check('Quick Ask in narrow margin: close button never covers Ask, placeholder fits, and real mouse press in middle of Ask submits', async () => {
    for (const [theme, light, width, height] of [
      ['proof', 'night', 1920, 1080],
      ['mordant', 'day', 1920, 1080],
      ['legenda', 'night', 1920, 1080],
      ['proof', 'night', 1280, 800],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/ui/index.html?fresh&theme=${theme}&light=${light}#reader/${textId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book .blk');
      if (!await page.locator('.book.turned').count()) {
        await page.keyboard.press('p');
        await page.waitForSelector('.book.turned .blk');
      }
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);

      const picked = await page.evaluate(() => {
        const col = document.querySelector('.book .column').getBoundingClientRect();
        const mid = col.left + col.width / 2;
        for (const b of document.querySelectorAll('.book [data-block]')) {
          const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) {
            const n = w.currentNode;
            if (n.length < 30 || n.parentElement.closest('.pn')) continue;
            const r = document.createRange();
            r.setStart(n, 0); r.setEnd(n, 20);
            const br = r.getBoundingClientRect();
            if (br.width > 20 && br.left >= col.left && br.right < mid - 8 && br.top >= col.top && br.bottom <= col.bottom) {
              const s = getSelection(); s.removeAllRanges(); s.addRange(r);
              return true;
            }
          }
        }
        return false;
      });
      assert.equal(picked, true, `${theme} ${width}: select words on left page`);
      await page.keyboard.press('Shift+A');
      await page.waitForSelector('.qk-leaf:not([hidden]) .qk-line');

      const geom = await page.evaluate(() => {
        const leaf = document.querySelector('.qk-leaf:not([hidden])');
        const closeBtn = leaf.querySelector('.lf-close');
        const askBtn = leaf.querySelector('.qk-send');
        const input = leaf.querySelector('.qk-line');
        const cr = closeBtn.getBoundingClientRect();
        const ar = askBtn.getBoundingClientRect();
        const ir = input.getBoundingClientRect();
        const overlaps = cr.left < ar.right - 0.5 && cr.right > ar.left + 0.5 && cr.top < ar.bottom - 0.5 && cr.bottom > ar.top + 0.5;
        const centerHit = document.elementFromPoint(ar.left + ar.width / 2, ar.top + ar.height / 2);
        // Measure placeholder text width in the input's exact font.
        const cs = getComputedStyle(input);
        const canvas = document.createElement('canvas').getContext('2d');
        canvas.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const phW = Math.ceil(canvas.measureText(input.placeholder || '').width);
        const innerW = Math.floor(ir.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
        return {
          narrow: leaf.classList.contains('is-narrow'),
          overlaps,
          hitIsAsk: Boolean(centerHit && (centerHit === askBtn || askBtn.contains(centerHit))),
          phW,
          innerW,
          askCenter: { x: ar.left + ar.width / 2, y: ar.top + ar.height / 2 },
        };
      });
      assert.equal(geom.overlaps, false, `${theme} ${width}: close button must not overlap Ask: ${JSON.stringify(geom)}`);
      assert.equal(geom.hitIsAsk, true, `${theme} ${width}: middle of Ask must hit Ask, not close: ${JSON.stringify(geom)}`);
      assert.ok(geom.innerW >= geom.phW - 2, `${theme} ${width}: placeholder must fit inside input (${geom.phW}px vs ${geom.innerW}px)`);

      await page.keyboard.type('What is the tide doing?');
      await page.mouse.click(geom.askCenter.x, geom.askCenter.y);
      await page.waitForSelector('.qk-leaf:not([hidden]) .qk-ans p', { timeout: 10000 });
      const ans = await page.locator('.qk-leaf .qk-ans').innerText();
      assert.ok(ans.trim().length > 0, `${theme} ${width}: real mouse click on Ask must submit and return an answer`);

      await page.keyboard.press('Escape');
      await page.waitForSelector('.qk-leaf', { state: 'detached' });
    }
  });

  await runner.check('zero uncaught page errors', () => assert.equal(errors.length, 0, errors.join(' | ')));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
