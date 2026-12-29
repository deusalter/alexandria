#!/usr/bin/env node
// UI test for margin polish (4a-4d):
// - 4a: Explain in facing pages stands in the outer margin (>= 190px) or over the facing page (< 190px), never over the paragraph being read.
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
    if (!n) return false;
    const r = document.createRange();
    r.setStart(n, 0); r.setEnd(n, Math.min(34, n.length));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    return true;
  }, idx);

  await runner.check('4a & 4b: Proof night 1920x1080 facing pages — Explain stands in outer margin off prose, resting notes step aside and return on close', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night&nav=left#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.book.turned').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.book.turned .blk');
    }
    await page.waitForSelector('.book .margin.left > .note, .book .margin.left > .gloss');
    assert.equal(await selectInBlock(1), true);
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.click('.selbar button:text-is("Explain")');
    await page.waitForSelector('.ex-leaf .ex-turn p');
    await page.click('.ex-leaf .ex-more');
    await page.waitForSelector('.ex-leaf .ex-turn[data-depth="more"] p');

    const info = await page.evaluate(() => {
      const leaf = document.querySelector('.ex-leaf');
      const lr = leaf.getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      const words = [...document.querySelectorAll('.book .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < col.right - 1 && r.top >= col.top && r.bottom <= col.bottom);
      const coversWords = words.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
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
        coversWords,
        aboveFoot: !foot || foot.height <= 0 || lr.bottom <= foot.top + 1,
        visibleOverlaps,
        stepped,
        scrolls: body.scrollHeight > body.clientHeight + 10,
      };
    });
    assert.equal(info.side, 'margin', `1920 facing Explain must stand in outer margin: ${JSON.stringify(info)}`);
    assert.ok(info.width >= 190, `Outer margin Explain must stay readable (>= 190px): ${JSON.stringify(info)}`);
    assert.equal(info.coversWords, false, `Outer margin Explain must cover zero words: ${JSON.stringify(info)}`);
    assert.equal(info.aboveFoot, true, `Explain must stay above .read-foot: ${JSON.stringify(info)}`);
    assert.equal(info.visibleOverlaps, 0, `No resting margin note/gloss may visibly lie under the margin leaf: ${JSON.stringify(info)}`);
    assert.ok(info.stepped > 0, `Resting items in that margin must step aside: ${JSON.stringify(info)}`);
    assert.equal(info.scrolls, true, `Long More explanation must scroll inside .lf-body: ${JSON.stringify(info)}`);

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
    assert.equal(info.side, 'facing', `1280x800 Explain must land on facing page: ${JSON.stringify(info)}`);
    assert.ok(info.width >= 240, `Facing-page Explain must stay readable (>= 240px): ${JSON.stringify(info)}`);
    assert.equal(info.coversLeft, false, `Facing-page Explain must never cover left page being read: ${JSON.stringify(info)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });
  });

  await runner.check('4c & 4d: Scrolled reading notes end above .read-foot, and peeking left bar in Full mode never overlaps .read-foot or .read-thread', async () => {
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
        // Enter Full mode and peek the left bar: #head must not overlap .read-foot or .read-thread.
        await page.keyboard.press('Shift+F');
        await page.waitForFunction(() => document.documentElement.classList.contains('reader-full'));
        await page.evaluate(() => {
          document.documentElement.dataset.railFolded = 'true';
          document.documentElement.dataset.railPeek = 'true';
        });
        await page.waitForTimeout(80);
        const peekInfo = await page.evaluate(() => {
          const head = document.getElementById('head').getBoundingClientRect();
          const foot = document.querySelector('.read-foot').getBoundingClientRect();
          const thread = document.querySelector('.read-thread')?.getBoundingClientRect();
          return {
            headRight: Math.round(head.right),
            footLeft: Math.round(foot.left),
            threadLeft: thread ? Math.round(thread.left) : null,
          };
        });
        assert.ok(peekInfo.headRight <= peekInfo.footLeft + 1, `${theme} ${width} Full peek: #head must not overlap .read-foot: ${JSON.stringify(peekInfo)}`);
        if (peekInfo.threadLeft !== null) {
          assert.ok(peekInfo.headRight <= peekInfo.threadLeft + 1, `${theme} ${width} Full peek: #head must not overlap .read-thread: ${JSON.stringify(peekInfo)}`);
        }
        await page.keyboard.press('Shift+F');
      }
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
