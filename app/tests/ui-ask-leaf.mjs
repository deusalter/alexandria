#!/usr/bin/env node
// UI test for the Ask shared leaf (facing pages):
// - Outer margin >= 340 px (2560x1440 facing, 1920x1080 scrolled): stands in the outer margin at 340-420 px, covering zero words.
// - Outer margin < 340 px (1920x1080 & 1280x800 facing): stands at 340-420 px on the facing page (or free space), never squeezed into a narrow strip and never over the passage.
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
      leafW: Math.round(lr.width),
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

  await runner.check('2560x1440 & 1920x1080 Proof night: wide outer margin at 2560 (>= 340px), facing page at 1920 (never squeezed to 216px), tall, whole-line bottom with fade, <= 2 actions + More', async () => {
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    await page.evaluate(async () => {
      window.AX?.store?.set('type', { ...window.AX.store.get('type', {}), size: 18, ownSize: true, turned: true }, { immediate: true });
      await window.AX?.store?.settled?.();
    });
    await page.goto(`${base}/ui/index.html?theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned .blk');
    await page.keyboard.press('j');
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-leaf .dl-line');
    await page.fill('.dl-leaf .dl-line', 'Why does the bell ring twice?');
    await page.press('.dl-leaf .dl-line', 'Enter');
    await page.waitForSelector('.dl-leaf .dl-more');

    const before = await inspectLeaf();
    assert.equal(before.side, 'margin', `2560 facing pages with >=340px outer margin must stand in margin: ${JSON.stringify(before)}`);
    assert.ok(before.leafW >= 340 && before.leafW <= 424, `2560 margin Ask leaf must have readable 340-420px width: ${JSON.stringify(before)}`);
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
      const { peekRail } = await import('/ui/js/rail.js');
      const head = document.getElementById('head');
      peekRail(true);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const leaf = document.querySelector('.dl-leaf');
      const lr = leaf.getBoundingClientRect();
      const hr = head.getBoundingClientRect();
      const overlapsHead = lr.left < hr.right - 1 && lr.right > hr.left + 1;
      const side = leaf.dataset.side;
      const root = document.documentElement;
      const diag = {
        nav: root.dataset.nav,
        rail: root.dataset.rail,
        folded: root.dataset.railFolded,
        peek: root.dataset.railPeek,
        bookPages: root.classList.contains('book-pages'),
        peekW: root.style.getPropertyValue('--rail-peek-w'),
        colLeft: Math.round(document.querySelector('.book.turned .column')?.getBoundingClientRect().left || 0),
        headW: Math.round(hr.width),
      };
      peekRail(false);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return { overlapsHead, side, leafLeft: Math.round(lr.left), headRight: Math.round(hr.right), diag };
    });
    assert.equal(movedClear.overlapsHead, false, `Ask leaf must move clear when left bar comes out: ${JSON.stringify(movedClear)}`);
    assert.equal(movedClear.side, 'margin', `With left bar open over left margin at 2560, leaf takes the other outer margin: ${JSON.stringify(movedClear)}`);

    // At 1920x1080 facing pages (outer margin < 340px), Ask leaf never squeezes into the narrow margin:
    // it stands at 340-420px on the facing page, tall, whole-line bottom, never covering the chosen passage.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(200);
    const at1920 = await inspectLeaf();
    assert.ok(['facing', 'clear'].includes(at1920.side), `1920 facing pages (<340px margin) must stand on facing page or free space: ${JSON.stringify(at1920)}`);
    assert.ok(at1920.leafW >= 340 && at1920.leafW <= 424, `1920 facing Ask leaf must keep 340-420px readable width: ${JSON.stringify(at1920)}`);
    assert.equal(at1920.narrow, false, `1920 facing Ask leaf must not be squeezed into is-narrow: ${JSON.stringify(at1920)}`);
    assert.equal(at1920.coversAsked, false, `1920 facing Ask leaf must never cover the chosen passage: ${JSON.stringify(at1920)}`);
    assert.equal(at1920.sliced, false, `1920 facing Ask leaf must end on a whole line: ${JSON.stringify(at1920)}`);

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

  await runner.check('1920x1080 Proof night scrolled: Quick Ask stands in the margin off prose and footer; margin Ask enters softly, caps height without scroll yank, and closes on press beside', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night&nav=left#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (await page.locator('.reading-host.turning').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.reading-host:not(.turning) .book .blk');
    }

    // Quick Ask (Shift+A) on a chosen phrase sits cleanly in the left margin, covering zero prose and staying above .read-foot.
    await page.evaluate(() => {
      const p = document.querySelectorAll('.book [data-block]')[2];
      const n = p.firstChild;
      const r = document.createRange();
      r.setStart(n, 0);
      r.setEnd(n, Math.min(28, n.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    const qkInfo = await page.evaluate(() => {
      const lr = document.querySelector('.qk-leaf').getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      const head = document.getElementById('head')?.getBoundingClientRect();
      const hitsCol = lr.left < col.right - 1 && lr.right > col.left + 1 && lr.top < col.bottom - 1 && lr.bottom > col.top + 1;
      const hitsFoot = Boolean(foot && foot.height > 0 && lr.bottom > foot.top + 1);
      const hitsHead = Boolean(head && head.width > 0 && lr.left < head.right - 1);
      return { side: document.querySelector('.qk-leaf').dataset.side, hitsCol, hitsFoot, hitsHead, lr: { l: Math.round(lr.left), r: Math.round(lr.right), b: Math.round(lr.bottom) } };
    });
    assert.equal(qkInfo.side, 'margin', `Scrolled Quick Ask must sit in the margin when wide enough: ${JSON.stringify(qkInfo)}`);
    assert.equal(qkInfo.hitsCol, false, `Scrolled Quick Ask must not cover book prose: ${JSON.stringify(qkInfo)}`);
    assert.equal(qkInfo.hitsFoot, false, `Scrolled Quick Ask must stay above .read-foot: ${JSON.stringify(qkInfo)}`);
    assert.equal(qkInfo.hitsHead, false, `Scrolled Quick Ask must stay clear of left bar: ${JSON.stringify(qkInfo)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    // Full Ask in scrolled left margin: soft .ov entry, capped .dl-said height, no huge scroll yank, closes on press beside.
    await page.evaluate(() => {
      const run = document.querySelector('.page-run');
      const p = document.querySelectorAll('.book [data-block]')[2];
      run.scrollTop += p.getBoundingClientRect().top - 200;
    });
    const scrollBefore = await page.evaluate(() => document.querySelector('.page-run').scrollTop);
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.margin.left > .dlg .dl-line:focus');
    const hasOv = await page.evaluate(() => document.querySelector('.margin.left > .dlg')?.classList.contains('ov'));
    assert.equal(hasOv, true, 'Scrolled margin Ask must use calm .ov entry');
    await page.fill('.margin.left > .dlg .dl-line', 'Summarize the harbour bell.');
    await page.press('.margin.left > .dlg .dl-line', 'Enter');
    await page.waitForFunction(() => document.querySelector('.margin.left > .dlg .dl-said')?.innerText.includes('Observation 14'));
    const marginAsk = await page.evaluate((before) => {
      const run = document.querySelector('.page-run');
      const said = document.querySelector('.margin.left > .dlg > .dl-said');
      const dlg = document.querySelector('.margin.left > .dlg').getBoundingClientRect();
      return {
        scrollJump: Math.round(run.scrollTop - before),
        saidScrolls: said.scrollHeight > said.clientHeight + 20,
        saidH: Math.round(said.getBoundingClientRect().height),
        dlgH: Math.round(dlg.height),
      };
    }, scrollBefore);
    assert.equal(marginAsk.saidScrolls, true, `Long scrolled margin answer must scroll inside .dl-said: ${JSON.stringify(marginAsk)}`);
    assert.ok(marginAsk.scrollJump < 200, `Long scrolled margin answer must not yank scroll far down: ${JSON.stringify(marginAsk)}`);
    assert.ok(marginAsk.dlgH < 780, `Long scrolled margin answer must stay compact inside the viewport: ${JSON.stringify(marginAsk)}`);

    // Press beside in empty prose closes the scrolled margin Ask cleanly.
    const beside = await page.evaluate(() => {
      const col = document.querySelector('.book .column').getBoundingClientRect();
      return { x: Math.round(col.left + col.width / 2), y: Math.round(col.top + 220) };
    });
    await page.mouse.click(beside.x, beside.y);
    await page.waitForSelector('.margin.left > .dlg', { state: 'detached' });
  });

  await runner.check('Turning the page or scrolling away while an answer streams closes orphaned leaf and shows an actionable Show toast', async () => {
    let release = null;
    let streamCount = 0;
    await page.unroute('**/api/summon');
    await page.route('**/api/summon', async (r) => {
      const b = r.request().postDataJSON();
      const id = `s-990${++streamCount}`;
      const text = `Delayed reply #${streamCount}: the tide turns past the breakwater.`;
      const turn = { id: `t-claude-${streamCount}`, by: 'claude', text, status: 'done' };
      const turns = [
        { id: `t-you-${streamCount}`, by: 'you', text: b.prompt || 'What happens next?', status: 'done' },
        turn,
      ];
      await new Promise((resolve) => { release = resolve; });
      const summonDoc = {
        id,
        agent: 'claude',
        date: new Date().toLocaleDateString('sv'),
        anchor: b.anchor || { textId, block: `${textId}:0` },
        prompt: b.prompt || 'What happens next?',
        response: [text],
        turns,
        followups: [],
        residue: { gloss: '', crossrefs: [], memory: [] },
      };
      fs.writeFileSync(path.join(root, 'summons', `${id}.json`), JSON.stringify(summonDoc, null, 2));
      const sse = [
        `event: started\ndata: ${JSON.stringify({ threadId: id, turnId: turn.id, agent: 'claude' })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ thread: summonDoc, turn })}\n\n`,
      ].join('');
      return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
    });

    // 1. Facing pages: ask on sheet 1, turn to sheet 2 while streaming -> leaf closes, then Show toast brings you back.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.reading-host.turning').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.reading-host.turning .book .blk');
    }
    await page.keyboard.press('j');
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.fill('.dl-leaf .dl-line', 'What happens at slack water?');
    await page.press('.dl-leaf .dl-line', 'Enter');
    await page.waitForFunction(() => Boolean(document.querySelector('.dl-leaf .ans-pulse')));
    await page.evaluate(() => { document.activeElement?.blur(); document.querySelector('.reading-host')?.focus?.(); });
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    release();
    await page.waitForFunction(() => {
      const t = document.getElementById('toast');
      return t && !t.hidden && /answered/i.test(t.textContent) && Boolean(t.querySelector('button'));
    });
    const showLabel = await page.locator('#toast button').first().textContent();
    assert.equal(showLabel.trim(), 'Show', `Toast must offer Show button, got ${showLabel}`);
    await page.locator('#toast button').first().click();
    await page.waitForFunction(() => document.querySelector('.dl-leaf .dl-said')?.innerText.includes('Delayed reply #1'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    // 2. Scrolled mode: scroll far away while answer streams -> Show toast appears even though .dlg stayed mounted off-screen.
    await page.keyboard.press('p');
    await page.waitForSelector('.reading-host:not(.turning) .book .blk');
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.margin.left > .dlg .dl-line:focus');
    await page.fill('.margin.left > .dlg .dl-line', 'And after the tide turns?');
    await page.press('.margin.left > .dlg .dl-line', 'Enter');
    await page.waitForFunction(() => Boolean(document.querySelector('.margin.left > .dlg .ans-pulse')));
    await page.evaluate(() => { document.querySelector('.page-run').scrollTop = 2200; });
    await page.waitForFunction(() => document.querySelector('.margin.left > .dlg').getBoundingClientRect().bottom < 0);

    release();
    await page.waitForFunction(() => {
      const t = document.getElementById('toast');
      return t && !t.hidden && /answered/i.test(t.textContent) && Boolean(t.querySelector('button'));
    });
    await page.locator('#toast button').first().click();
    await page.waitForFunction(() => {
      const r = document.querySelector('.margin.left > .dlg')?.getBoundingClientRect();
      return Boolean(r && r.top >= -40 && r.top < innerHeight - 80);
    });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.margin.left > .dlg', { state: 'detached' });
  });

  await runner.check('Short Ask leaf keeps 1 action + More and quieter knows receipt; resting margin Explain + Ask stay short (2-3 lines) and open on press', async () => {
    await page.unroute('**/api/summon');
    let shortN = 0;
    await page.route('**/api/summon', async (r) => {
      shortN++;
      const b = r.request().postDataJSON?.() || {};
      const id = `s-short-${shortN}`;
      const isExplain = b.mode === 'explain' || b.kind === 'explain';
      const text = isExplain
        ? 'The harbour bell sounds twice at slack water before the ebb begins, warning coasters near the breakwater shoals to check their lines and watch the set of the tide along the outer wall.'
        : 'Two strokes mark slack water before the ebb begins, a standard coastal signal along nineteenth-century stone breakwaters so vessels clear the channel in time.';
      const knows = { workId: work.id, summary: 'this page, 1 earlier question, the story so far', items: [{ kind: 'chapter', label: 'Chapter One', href: `#reader/${textId}` }] };
      const turn = {
        id: `t-short-${shortN}`,
        by: 'claude',
        text,
        status: 'done',
        at: new Date().toISOString(),
        route: { tier: 'quick', strongerModel: 'opus', strongerLabel: 'Opus' },
        knows,
      };
      const turns = [
        { id: `t-q-${shortN}`, by: 'you', text: b.prompt || 'Why twice?', status: 'done', at: new Date().toISOString() },
        turn,
      ];
      const doc = {
        id,
        agent: 'claude',
        ...(isExplain ? { kind: 'explain', explain: { depth: 'brief', wholePage: false } } : {}),
        date: new Date().toLocaleDateString('sv'),
        anchor: b.anchor || { workId: work.id, textId, block: `${textId}:0`, quote: 'The harbour bell' },
        prompt: b.prompt || 'Why twice?',
        response: [text],
        turns,
        followups: [],
        residue: { gloss: '', crossrefs: [], memory: [] },
      };
      fs.writeFileSync(path.join(root, 'summons', `${id}.json`), JSON.stringify(doc, null, 2));
      const sse = [
        `event: started\ndata: ${JSON.stringify({ threadId: id, turnId: turn.id, agent: 'claude' })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ thread: doc, turn, knows })}\n\n`,
      ].join('');
      return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
    });

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.reading-host.turning').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.reading-host.turning .book .blk');
    }
    // Turn to a clean spread with no earlier cards.
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);

    // 1. Short answer in Ask leaf -> only 1 primary next action + More (Ask Opus & Open out folded in More), quiet knows label.
    await page.keyboard.press('j');
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.fill('.dl-leaf .dl-line', 'Why twice?');
    await page.press('.dl-leaf .dl-line', 'Enter');
    await page.waitForSelector('.dl-leaf .dl-knows-toggle');
    const shortLeaf = await page.evaluate(() => {
      const foot = document.querySelector('.dl-leaf .dl-foot');
      const directBtns = [...foot.querySelectorAll(':scope > button:not([hidden])')].map((b) => b.textContent.trim());
      const trayBtns = [...foot.querySelectorAll('.dl-more-tray button')].map((b) => b.textContent.trim());
      const trayHidden = foot.querySelector('.dl-more-tray')?.hidden === true;
      const knows = document.querySelector('.dl-leaf .dl-knows-toggle')?.textContent?.trim() || '';
      return { directBtns, trayBtns, trayHidden, knows };
    });
    assert.ok(shortLeaf.directBtns.includes('More'), `Short Ask leaf must have More button: ${JSON.stringify(shortLeaf)}`);
    const shortNonMore = shortLeaf.directBtns.filter((t) => t !== 'More');
    assert.equal(shortNonMore.length, 1, `Short Ask leaf keeps 1 next action beside More (no Ask Opus / Open out clutter): ${JSON.stringify(shortLeaf)}`);
    assert.equal(shortLeaf.trayHidden, true, `More tray starts closed: ${JSON.stringify(shortLeaf)}`);
    assert.ok(shortLeaf.trayBtns.some((t) => /Opus/i.test(t)) && shortLeaf.trayBtns.includes('Open out'), `Ask Opus and Open out stay tucked inside More for short answers: ${JSON.stringify(shortLeaf)}`);
    assert.equal(shortLeaf.knows, 'This page · 1 earlier · story so far', `Quiet receipt drops "knows:" and uses concise words: ${JSON.stringify(shortLeaf)}`);

    // Close Ask so its resting card stands in the margin; then Explain the same spread and close it too.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
    await page.keyboard.press('e');
    await page.waitForSelector('.ex-leaf .ex-turn');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });

    // Both resting cards in the Proof night 1920 margin stay short (<= 175px each, <= 340px combined) and open on a press.
    await page.waitForFunction(() => [...document.querySelectorAll('.book .margin > .gloss')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.height > 20 && r.left >= 0 && r.right <= innerWidth;
    }).length >= 2);
    const resting = await page.evaluate(() => {
      const vis = [...document.querySelectorAll('.book .margin > .gloss')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 40 && r.height > 20 && r.left >= 0 && r.right <= innerWidth;
      });
      return vis.map((el) => ({
        isExplain: el.classList.contains('ex-sign'),
        h: Math.round(el.getBoundingClientRect().height),
        toggleH: el.querySelector('.gloss-toggle') ? Math.round(el.querySelector('.gloss-toggle').getBoundingClientRect().height) : 0,
        gxClamp: getComputedStyle(el.querySelector('.gx') || el).webkitLineClamp,
      }));
    });
    assert.ok(resting.length >= 2, `Expected both Explain and Ask resting cards in margin: ${JSON.stringify(resting)}`);
    for (const card of resting) {
      assert.ok(card.h <= 175, `Resting margin card must stay short (2-3 lines), got ${JSON.stringify(card)}`);
      assert.ok(card.toggleH <= 30, `Resting card "Read the rest" control must stay on one line, got ${JSON.stringify(card)}`);
    }
    const combinedH = resting.reduce((sum, c) => sum + c.h, 0);
    assert.ok(combinedH <= 340, `Explain + Ask resting cards together must stay calm beside the spread (<= 340px), got ${combinedH}: ${JSON.stringify(resting)}`);

    // Explain and Ask resting cards start their words at the exact same x (with the same gap to the theme's left strip)
    // across Proof, Mordant, Legenda, Habitus, and TACET, and Proof's "Claude · Explained" stays on one line when width allows.
    for (const theme of ['proof', 'mordant', 'legenda', 'habitus', 'tacet']) {
      await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), theme);
      await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const align = await page.evaluate(() => {
        const vis = [...document.querySelectorAll('.book .margin > .gloss')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 40 && r.height > 20 && r.left >= 0 && r.right <= innerWidth;
        });
        const ex = vis.find((el) => el.classList.contains('ex-sign'));
        const ask = vis.find((el) => !el.classList.contains('ex-sign'));
        if (!ex || !ask) return { missing: true, count: vis.length };
        const textRects = (node) => {
          const rng = document.createRange();
          const out = [];
          const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          while (walk.nextNode()) {
            const n = walk.currentNode;
            if (!n.nodeValue?.trim()) continue;
            rng.selectNodeContents(n);
            for (const r of rng.getClientRects()) if (r.width > 1 && r.height > 1) out.push(r);
          }
          return out;
        };
        const exWho = ex.querySelector('.ex-sign-who');
        const exWhoRects = exWho ? textRects(exWho) : [];
        const exLeadRects = textRects(ex.querySelector('.ex-sign-lead') || ex);
        const askFirstEl = ask.querySelector(':scope > .gq') || ask.querySelector(':scope > .who') || ask;
        const askFirstRects = textRects(askFirstEl);
        const askWhoRects = textRects(ask.querySelector(':scope > .who') || ask);
        const exWhoLines = new Set(exWhoRects.map((r) => Math.round(r.top / 4))).size;
        return {
          exCardLeft: Math.round(ex.getBoundingClientRect().left * 10) / 10,
          askCardLeft: Math.round(ask.getBoundingClientRect().left * 10) / 10,
          exPadLeft: Math.round(parseFloat(getComputedStyle(ex).paddingLeft) * 10) / 10,
          askPadLeft: Math.round(parseFloat(getComputedStyle(ask).paddingLeft) * 10) / 10,
          exTextLeft: exWhoRects[0] ? Math.round(exWhoRects[0].left * 10) / 10 : -1,
          exLeadLeft: exLeadRects[0] ? Math.round(exLeadRects[0].left * 10) / 10 : -1,
          askTextLeft: askFirstRects[0] ? Math.round(askFirstRects[0].left * 10) / 10 : -1,
          askWhoLeft: askWhoRects[0] ? Math.round(askWhoRects[0].left * 10) / 10 : -1,
          exWhoLines,
        };
      });
      assert.ok(!align.missing, `${theme}: expected both Explain and Ask cards visible: ${JSON.stringify(align)}`);
      assert.ok(Math.abs(align.exPadLeft - align.askPadLeft) <= 1, `${theme}: Explain and Ask padding-left must match: ${JSON.stringify(align)}`);
      assert.ok(Math.abs(align.exTextLeft - align.askTextLeft) <= 1, `${theme}: Explain and Ask words must start at the same x: ${JSON.stringify(align)}`);
      assert.ok(Math.abs(align.exLeadLeft - align.askTextLeft) <= 1, `${theme}: Explain summary and Ask words must start at the same x: ${JSON.stringify(align)}`);
      if (theme === 'legenda') {
        assert.ok(align.exTextLeft - align.exCardLeft >= 18, `Legenda Explain words must stand clear of the left strip: ${JSON.stringify(align)}`);
      }
      if (theme === 'proof') {
        assert.equal(align.exWhoLines, 1, `Proof "Claude · Explained" must stay on one line at 1920: ${JSON.stringify(align)}`);
      }
    }
    await page.evaluate(() => window.AX.userSetTheme('proof', { quiet: true }));
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof');

    // Clicking the resting Ask margin card opens its full conversation in the leaf.
    await page.locator('.book .margin > .gloss:not(.ex-sign)').last().click();
    await page.waitForSelector('.dl-leaf .dl-a .ans-body');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
  });

  await runner.check('Clamped margin glosses decide Read the rest from real screen overflow across 20/34/35/40/80 words, 1280 & 1920, Mordant/Proof/Selvedge, and type size', async () => {
    const wordsOf = (n, tag) => {
      const pool = ['harbour', 'bell', 'lantern', 'breakwater', 'shoal', 'channel', 'tide', 'watch', 'keeper', 'sound', 'signal', 'drift', 'current', 'stone', 'ledger', 'fog'];
      const out = [tag];
      for (let i = 1; i < n; i++) out.push(pool[i % pool.length]);
      return out.join(' ') + '.';
    };

    const propDir = path.join(root, 'proposals');
    const sumDir = path.join(root, 'summons');
    fs.mkdirSync(propDir, { recursive: true });
    fs.mkdirSync(sumDir, { recursive: true });
    // Clear summons from earlier checks so only this check's spaced glosses stand in the margin (no crowding-fold).
    for (const f of fs.readdirSync(sumDir)) if (f.endsWith('.json')) fs.rmSync(path.join(sumDir, f), { force: true });

    const blockIds = await page.evaluate(() => [...document.querySelectorAll('.book [data-block]')].map((b) => b.dataset.block));
    assert.ok(blockIds.length >= 18, `Expected >= 18 blocks in chapter, got ${blockIds.length}`);

    // Seed an untaken two-agent conversation and an Ask answer alongside taken notes of 20, 34, 35, 40, and 80 words
    // plus a 35-word reading-report claim and a 35-word taken claim from two agents.
    const twoId = 's-two-clamp-1';
    fs.writeFileSync(path.join(sumDir, `${twoId}.json`), JSON.stringify({
      id: twoId,
      agent: 'claude',
      two: ['claude', 'codex'],
      date: '2026-01-02',
      prompt: 'Do the two soundings agree?',
      parting: { by: 'claude', against: 'codex', text: wordsOf(35, 'TwoAgent35') },
      anchor: { workId: work.id, textId, block: blockIds[14], quote: '' },
      turns: [],
      response: [wordsOf(35, 'TwoAgent35')],
    }, null, 2));

    const askId = 's-ask-clamp-1';
    fs.writeFileSync(path.join(sumDir, `${askId}.json`), JSON.stringify({
      id: askId,
      agent: 'claude',
      date: '2026-01-02',
      prompt: 'What marks the tide?',
      anchor: { workId: work.id, textId, block: blockIds[16], quote: '' },
      turns: [
        { id: 'q-c1', by: 'you', text: 'What marks the tide?', status: 'done' },
        { id: 'a-c1', by: 'claude', text: wordsOf(20, 'Ask20'), status: 'done' },
      ],
      response: [wordsOf(20, 'Ask20')],
    }, null, 2));

    const takenRows = [
      { id: 'pn-20', block: blockIds[0], text: wordsOf(20, 'Taken20') },
      { id: 'pn-34', block: blockIds[2], text: wordsOf(34, 'Taken34') },
      { id: 'pn-35', block: blockIds[4], text: wordsOf(35, 'Taken35') },
      { id: 'pn-40', block: blockIds[6], text: wordsOf(40, 'Taken40') },
      { id: 'pn-80', block: blockIds[8], text: wordsOf(80, 'Taken80') },
      { id: 'pn-300', block: blockIds[17], text: wordsOf(300, 'Taken300') },
      { id: 'pn-report-35', block: blockIds[10], text: wordsOf(35, 'Report35'), reason: 'e-701: reading report claim' },
      { id: 'pn-two-35', block: blockIds[12], text: wordsOf(35, 'FromTwo35'), reason: `${twoId}: from two agents` },
    ];
    fs.writeFileSync(
      path.join(propDir, 'notes.jsonl'),
      takenRows.map((r) => JSON.stringify({
        id: r.id,
        status: 'accepted',
        by: 'claude',
        agent: 'claude',
        target: r.block,
        note: r.text,
        ...(r.reason ? { reason: r.reason } : {}),
        date: '2026-01-02',
      })).join('\n') + '\n',
    );

    const checkAllGlosses = async (label) => {
      await page.waitForFunction(() => document.querySelectorAll('.book .margin > .gloss[data-taken]').length >= 7);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const rows = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('.book .margin > .gloss:not(.ex-sign)')) {
          if (el.hidden || el.classList.contains('folded')) continue;
          const gx = el.querySelector(':scope > .gx');
          const gq = el.querySelector(':scope > .gq .mk-asked');
          const toggle = el.querySelector(':scope > .gloss-toggle');
          const gxCut = Boolean(gx && gx.clientHeight > 0 && gx.scrollHeight > gx.clientHeight + 2);
          const gqCut = Boolean(gq && gq.clientHeight > 0 && gq.scrollHeight > gq.clientHeight + 2);
          const toggleVisible = Boolean(toggle && !toggle.hidden && toggle.getBoundingClientRect().height > 0);
          out.push({
            taken: el.dataset.taken || null,
            two: el.dataset.two || null,
            expanded: el.classList.contains('is-expanded'),
            cut: gxCut || gqCut,
            gxScroll: gx ? gx.scrollHeight : 0,
            gxClient: gx ? gx.clientHeight : 0,
            toggleVisible,
            toggleText: toggle ? toggle.textContent.trim() : '',
          });
        }
        return out;
      });
      assert.ok(rows.length >= 9, `${label}: expected all seeded glosses in margin, got ${rows.length}`);
      for (const r of rows) {
        if (r.cut) {
          assert.equal(r.toggleVisible, true, `${label}: cut gloss has no visible way to read the rest: ${JSON.stringify(r)}`);
          if (r.taken) {
            assert.equal(r.toggleText, 'Read the rest', `${label}: cut taken note must say Read the rest: ${JSON.stringify(r)}`);
          } else if (!r.two) {
            assert.equal(r.toggleText, 'Read the rest', `${label}: cut Ask gloss must say Read the rest: ${JSON.stringify(r)}`);
          }
        } else if (r.taken && !r.expanded) {
          assert.equal(r.toggleVisible, false, `${label}: uncut taken note must not show Read the rest: ${JSON.stringify(r)}`);
        }
      }
      return rows;
    };

    // Open scrolled reading in Mordant at 1280x800 first.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (await page.locator('.reading-host.turning').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.reading-host:not(.turning) .book .blk');
    }

    const mordant1280 = await checkAllGlosses('mordant 1280x800');
    const note35 = mordant1280.find((r) => r.taken === 'pn-35');
    assert.ok(note35 && note35.cut && note35.toggleVisible && note35.toggleText === 'Read the rest', `35-word taken note at 1280x800 must be cut with Read the rest: ${JSON.stringify(note35)}`);

    // Expanding the 35-word taken note via its button shows every word; Show less folds it back.
    const taken35 = page.locator('.book .margin > .gloss[data-taken="pn-35"]');
    await taken35.scrollIntoViewIfNeeded();
    await taken35.locator('.gloss-toggle').click();
    await page.waitForFunction(() => document.querySelector('.book .margin > .gloss[data-taken="pn-35"]')?.classList.contains('is-expanded'));
    const expanded35 = await taken35.evaluate((el) => {
      const gx = el.querySelector(':scope > .gx');
      const btn = el.querySelector(':scope > .gloss-toggle');
      return {
        cut: gx.scrollHeight > gx.clientHeight + 2,
        btnText: btn.textContent.trim(),
        expanded: btn.getAttribute('aria-expanded'),
        text: gx.textContent.trim(),
      };
    });
    assert.equal(expanded35.cut, false, `Expanded 35-word taken note must not be cut: ${JSON.stringify(expanded35)}`);
    assert.equal(expanded35.btnText, 'Show less');
    assert.equal(expanded35.expanded, 'true');
    await taken35.locator('.gloss-toggle').click();
    await page.waitForFunction(() => !document.querySelector('.book .margin > .gloss[data-taken="pn-35"]')?.classList.contains('is-expanded'));

    // Clicking the body text of the 35-word reading-report claim opens it too.
    const report35 = page.locator('.book .margin > .gloss[data-taken="pn-report-35"]');
    await report35.scrollIntoViewIfNeeded();
    await report35.locator('.gx').click();
    await page.waitForFunction(() => document.querySelector('.book .margin > .gloss[data-taken="pn-report-35"]')?.classList.contains('is-expanded'));
    await report35.locator('.gloss-toggle').click();
    await page.waitForFunction(() => !document.querySelector('.book .margin > .gloss[data-taken="pn-report-35"]')?.classList.contains('is-expanded'));

    // Keyboard Enter on the 35-word two-agent claim's button opens it.
    const fromTwo35 = page.locator('.book .margin > .gloss[data-taken="pn-two-35"]');
    await fromTwo35.scrollIntoViewIfNeeded();
    await fromTwo35.locator('.gloss-toggle').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.book .margin > .gloss[data-taken="pn-two-35"]')?.classList.contains('is-expanded'));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.book .margin > .gloss[data-taken="pn-two-35"]')?.classList.contains('is-expanded'));

    // Resize to 1920x1080 and check Mordant, Proof, and Selvedge at both 1920x1080 and 1280x800, plus type size change.
    for (const theme of ['mordant', 'proof', 'selvedge']) {
      await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), theme);
      await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      for (const vp of [{ width: 1920, height: 1080 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(160);
        await checkAllGlosses(`${theme} ${vp.width}x${vp.height}`);
      }
    }

    // Expanding a very long (300-word) note, scrolling to its "Show less" button, and clicking "Show less"
    // brings the collapsed card back into sight instead of leaving the reader looking well below it.
    const taken300 = page.locator('.book .margin > .gloss[data-taken="pn-300"]');
    await taken300.scrollIntoViewIfNeeded();
    await taken300.locator('.gloss-toggle').click();
    await page.waitForFunction(() => document.querySelector('.book .margin > .gloss[data-taken="pn-300"]')?.classList.contains('is-expanded'));
    await taken300.locator('.gloss-toggle').scrollIntoViewIfNeeded();
    await taken300.locator('.gloss-toggle').click();
    await page.waitForFunction(() => !document.querySelector('.book .margin > .gloss[data-taken="pn-300"]')?.classList.contains('is-expanded'));
    const afterCollapse300 = await taken300.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const sr = el.closest('.scroller, .page-run')?.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), scTop: sr ? Math.round(sr.top) : 0, scBottom: sr ? Math.round(sr.bottom) : innerHeight };
    });
    assert.ok(afterCollapse300.top >= afterCollapse300.scTop && afterCollapse300.top < afterCollapse300.scBottom - 40, `Show less on a 300-word note must keep the collapsed card in sight: ${JSON.stringify(afterCollapse300)}`);

    // Type size bump (largest 24 vs smallest 17 via the real Type dial) re-evaluates which glosses are cut.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => window.AX.userSetTheme('mordant', { quiet: true }));
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant');
    await page.locator('.read-foot button', { hasText: 'Type' }).click();
    await page.waitForSelector('.type-line:not([hidden]) [data-k="size"]');
    const dial = page.locator('.type-line [data-k="size"]');
    await dial.focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(160);
    await checkAllGlosses('mordant 1920x1080 size=max');
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(160);
    await checkAllGlosses('mordant 1920x1080 size=min');
    await page.keyboard.press('Escape');
  });

  await runner.check('zero uncaught page errors', () => assert.equal(errors.length, 0, errors.join(' | ')));
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
