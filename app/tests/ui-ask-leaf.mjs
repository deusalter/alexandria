#!/usr/bin/env node
// UI test for the Ask shared leaf (facing pages):
// - Outer margin >= 190 px (1920x1080): stands in the outer margin (left or right page), narrow and tall, covering zero words.
// - Outer margin < 190 px (1280x800): stands over the page as tall as room allows, beside or below the passage, never over it.
// - Long answer scrolls inside .dl-said, ends on a whole line with scroll-edge fade, keeping Reply, Send, and actions pinned.
// - At most two footer actions show directly under Reply, with the rest tucked behind "More" (accessible by keyboard & Esc).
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
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ask-leaf-'));
let srv = null;
let browser = null;

try {
  await ensureArchiveLayout(root);
  const msDir = path.join(root, 'manuscripts', 'ms-draft');
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, '01.md'), 'A single paragraph in the draft.\n');
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: 'ms-draft',
    title: 'The Salt Road',
    kind: 'novel',
    chapters: [{ id: 'ms-draft/01', n: 1, title: 'One', file: '01.md' }],
  }));

  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const body = Array.from({ length: 18 }, (_, i) =>
    `Paragraph ${i + 1}: The harbour bell sounded twice before the morning tide turned across the stone breakwater, and the lanterns along the western quay still burned pale against the grey salt mist.`,
  );
  const { work } = await importEpubApi(
    base,
    createSampleEpub({ title: 'The Northern Watch', author: 'H. Vance', chapters: [{ title: 'Chapter One', body }] }),
    'northern-watch.epub',
    srv.token,
  );
  const meta = await (await fetch(`${base}/api/works/${work.id}`, { headers })).json();
  const textId = meta.texts?.[0]?.id || work.id;

  const mockAgents = [
    { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
    { id: 'codex', installed: true, signedIn: true, version: '0.180.0' },
    { id: 'antigravity', installed: true, signedIn: true, version: '1.2.0' },
  ];

  const longAnswer = Array.from({ length: 14 }, (_, i) =>
    `Observation ${i + 1}: The double stroke of the harbour bell marked slack water before the ebb, giving boats anchored behind the stone breakwater a brief interval to clear the bar before the cross-current rose.`,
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
    const agent = b.agent || 'claude';
    const turn = { id: `t-${agent}`, by: agent, text: longAnswer, status: 'done' };
    const thread = {
      id: 's-leaf-long-1',
      turns: [
        { id: 't-you', by: 'you', text: b.prompt || 'Why does the bell ring twice?', status: 'done' },
        turn,
      ],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId: 's-leaf-long-1', turnId: turn.id, agent })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: longAnswer })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn })}\n\n`,
    ].join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  const inspectLeaf = () => page.evaluate(() => {
    const leaf = document.querySelector('.dl-leaf');
    const said = leaf.querySelector('.dl-said');
    const form = leaf.querySelector('.dl-form');
    const foot = leaf.querySelector('.dl-foot');
    const send = leaf.querySelector('.dl-send');
    const lr = leaf.getBoundingClientRect();
    const sr = said.getBoundingClientRect();
    const fr = form.getBoundingClientRect();
    const sendR = send.getBoundingClientRect();
    const ftr = foot.getBoundingClientRect();
    const col = document.querySelector('.book .column').getBoundingClientRect();
    const allText = [...document.querySelectorAll('.book .column [data-block], .book .column .text-head')]
      .flatMap(b => [...b.getClientRects()])
      .filter(r => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < col.right - 1 && r.top >= col.top && r.bottom <= col.bottom);
    const coversAny = allText.some(r => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
    const asked = [...document.querySelectorAll('.book .asked')].flatMap(m => [...m.getClientRects()]);
    const coversAsked = asked.some(r => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
    const rng = document.createRange();
    const walk = document.createTreeWalker(said, NodeFilter.SHOW_TEXT);
    let sliced = false;
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (!n.nodeValue?.trim()) continue;
      rng.selectNodeContents(n);
      for (const b of rng.getClientRects()) {
        if (b.height < 4) continue;
        const top = b.top - sr.top, bot = b.bottom - sr.top;
        if (top < said.clientHeight - 2 && bot > said.clientHeight + 2) sliced = true;
      }
    }
    const directBtns = [...foot.querySelectorAll(':scope > button:not([hidden])')].map(b => b.textContent.trim());
    return {
      side: leaf.dataset.side,
      narrow: leaf.classList.contains('is-narrow'),
      leafH: Math.round(lr.height),
      coversAny,
      coversAsked,
      sliced,
      scrollBottom: said.hasAttribute('data-scroll-bottom'),
      saidScrollable: said.scrollHeight > said.clientHeight + 20,
      saidAtTop: said.scrollTop === 0,
      formInLeaf: fr.top >= lr.top && fr.bottom <= lr.bottom + 1,
      sendInLeaf: sendR.top >= lr.top && sendR.bottom <= lr.bottom + 1 && sendR.right <= lr.right + 1,
      footInLeaf: ftr.top >= lr.top && ftr.bottom <= lr.bottom + 1,
      directBtns,
      trayHidden: leaf.querySelector('.dl-more-tray')?.hidden === true,
    };
  });

  await runner.check('1920x1080 Proof night: chosen passage on left page stands in outer margin covering zero words, tall, whole-line bottom with fade, <= 2 actions + More', async () => {
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.book.turned').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.book.turned .blk');
    }
    await page.keyboard.press('j');
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-leaf .dl-line');
    await page.fill('.dl-leaf .dl-line', 'Why does the bell ring twice?');
    await page.press('.dl-leaf .dl-line', 'Enter');
    await page.waitForSelector('.dl-leaf .dl-more');

    const before = await inspectLeaf();
    assert.equal(before.side, 'margin', `1920 facing pages with >=190px outer margin must stand in margin: ${JSON.stringify(before)}`);
    assert.equal(before.coversAny, false, `Margin Ask leaf must cover zero words or title: ${JSON.stringify(before)}`);
    assert.ok(before.leafH >= 700, `Margin Ask leaf with long answer should use full page height, got ${before.leafH}`);
    assert.ok(before.saidScrollable && before.saidAtTop, `Long answer starts at top and scrolls: ${JSON.stringify(before)}`);
    assert.equal(before.sliced, false, `Long answer must end on a whole line without slicing glyphs: ${JSON.stringify(before)}`);
    assert.equal(before.scrollBottom, true, `Overflowing answer shows bottom fade attribute: ${JSON.stringify(before)}`);
    assert.ok(before.formInLeaf && before.sendInLeaf && before.footInLeaf, `Reply, Send, and actions stay pinned inside leaf: ${JSON.stringify(before)}`);
    assert.ok(before.trayHidden, 'Overflow actions start folded behind More');
    const nonMore = before.directBtns.filter(t => t !== 'More');
    assert.ok(nonMore.length <= 2 && before.directBtns.includes('More'), `At most 2 actions beside Reply + More, got: ${JSON.stringify(before.directBtns)}`);

    // Scroll .dl-said down: Reply, Send, and actions stay pinned in sight and top fade appears.
    const afterScroll = await page.evaluate(() => {
      const leaf = document.querySelector('.dl-leaf');
      const said = leaf.querySelector('.dl-said');
      said.scrollTop = said.scrollHeight;
      said.dispatchEvent(new Event('scroll'));
      const lr = leaf.getBoundingClientRect();
      const fr = leaf.querySelector('.dl-form').getBoundingClientRect();
      const ftr = leaf.querySelector('.dl-foot').getBoundingClientRect();
      return {
        scrolled: said.scrollTop > 50,
        scrollTopAttr: said.hasAttribute('data-scroll-top'),
        scrollBottomAttr: said.hasAttribute('data-scroll-bottom'),
        formInLeaf: fr.bottom <= lr.bottom + 1,
        footInLeaf: ftr.bottom <= lr.bottom + 1,
      };
    });
    assert.ok(afterScroll.scrolled && afterScroll.scrollTopAttr && !afterScroll.scrollBottomAttr, `Scroll fades track scroll position: ${JSON.stringify(afterScroll)}`);
    assert.ok(afterScroll.formInLeaf && afterScroll.footInLeaf, `Controls stay pinned after scrolling: ${JSON.stringify(afterScroll)}`);

    // Expand More by keyboard (focus + Enter) -> reveals remaining actions; Esc folds More without closing the leaf.
    await page.locator('.dl-leaf .dl-more').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.dl-leaf .dl-more-tray:not([hidden])');
    const trayBtns = await page.locator('.dl-leaf .dl-more-tray button:not([hidden])').allTextContents();
    assert.ok(trayBtns.some(t => /Codex too/.test(t)) && trayBtns.some(t => /Antigravity too/.test(t)) && trayBtns.some(t => /Look through/.test(t)), `Expected overflow actions in More tray, got: ${JSON.stringify(trayBtns)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf .dl-more-tray[hidden]', { state: 'attached' });
    assert.equal(await page.locator('.dl-leaf').count(), 1, 'First Escape closes More tray without closing the Ask leaf');

    // Left bar comes out over the left margin while the leaf stands there: leaf moves clear of #head (never half and half).
    const movedClear = await page.evaluate(async () => {
      const head = document.getElementById('head');
      const prevStyle = head.getAttribute('style') || '';
      document.documentElement.dataset.nav = 'left';
      document.documentElement.dataset.rail = 'over';
      document.documentElement.dataset.railFolded = 'true';
      head.style.cssText = 'position:fixed;inset:0 auto 0 0;width:220px;height:100%;opacity:1;pointer-events:auto;';
      document.documentElement.dataset.railPeek = 'true';
      await new Promise((r) => setTimeout(r, 40));
      const leaf = document.querySelector('.dl-leaf');
      const lr = leaf.getBoundingClientRect();
      const hr = head.getBoundingClientRect();
      const overlapsHead = lr.left < hr.right - 1 && lr.right > hr.left + 1;
      const side = leaf.dataset.side;
      delete document.documentElement.dataset.nav;
      delete document.documentElement.dataset.rail;
      delete document.documentElement.dataset.railFolded;
      delete document.documentElement.dataset.railPeek;
      head.setAttribute('style', prevStyle);
      return { overlapsHead, side, leafLeft: Math.round(lr.left), headRight: Math.round(hr.right) };
    });
    assert.equal(movedClear.overlapsHead, false, `Ask leaf must move clear when left bar comes out: ${JSON.stringify(movedClear)}`);
    assert.equal(movedClear.side, 'margin', `With left bar open over left margin at 1920, leaf takes the other outer margin: ${JSON.stringify(movedClear)}`);

    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
  });

  await runner.check('1280x800 Mordant day: narrow margin falls back over the page as tall as room allows, never over the chosen passage, ending on a whole line', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.book.turned').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.book.turned .blk');
    }
    await page.keyboard.press('j');
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-leaf .dl-line');
    await page.fill('.dl-leaf .dl-line', 'Why does the bell ring twice?');
    await page.press('.dl-leaf .dl-line', 'Enter');
    await page.waitForSelector('.dl-leaf .dl-more');

    const info = await inspectLeaf();
    assert.ok(['below', 'above', 'facing'].includes(info.side), `1280 narrow margin should sit below/above or on facing page: ${JSON.stringify(info)}`);
    assert.equal(info.coversAsked, false, `Ask leaf must never cover the chosen passage: ${JSON.stringify(info)}`);
    assert.ok(info.leafH >= 420, `Long answer over the page should use full available height, got ${info.leafH}`);
    assert.equal(info.sliced, false, `1280 long answer must end on a whole line: ${JSON.stringify(info)}`);
    assert.equal(info.scrollBottom, true, `1280 overflowing answer shows bottom fade: ${JSON.stringify(info)}`);
    assert.ok(info.formInLeaf && info.sendInLeaf && info.footInLeaf, `Controls stay pinned at 1280: ${JSON.stringify(info)}`);
  });

  await runner.check('zero uncaught page errors', () => assert.equal(errors.length, 0, errors.join(' | ')));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
