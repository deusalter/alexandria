#!/usr/bin/env node
// UI test for opening Ask from the left bar while reading:
// - Never overlaps #rail-corner (|-> <- ->) across facing and scrolled modes, Full on and off, 1280x800 to 2560x1440.
// - Clicking #ask in a peeking left bar immediately dismisses the peek so Ask gets the full free margin.
// - Heading ("Ask" + close) always stands above the writing line (never writing line above its own heading).
// - In wide outer margins (>= 340 px, e.g. 2560x1440 facing), stands beside the page covering zero words;
//   where the outer margin cannot hold a readable 340 px card (1280x800 or 1920x1080 facing), uses the
//   facing-page leaf (340-420 px wide, covering zero words on the page being read) and never lays the book out again.
// - With one agent installed, names both the agent and the model, and lets you change the model as with three.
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
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ask-from-bar-'));
let srv = null;
let browser = null;

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const body = Array.from({ length: 42 }, (_, i) =>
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

  let agentSet = 'three';
  const summonLog = [];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/api/agents', (r) => {
    if (agentSet === 'one') {
      return r.fulfill({
        json: [
          {
            id: 'claude',
            installed: true,
            signedIn: true,
            version: '2.1.4',
            models: [
              { id: 'haiku', label: 'Haiku' },
              { id: 'sonnet', label: 'Sonnet' },
              { id: 'opus', label: 'Opus' },
            ],
          },
          { id: 'codex', installed: false, signedIn: false, version: null, models: [] },
          { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
        ],
      });
    }
    return r.fulfill({
      json: [
        { id: 'claude', installed: true, signedIn: true, version: '2.1.4', models: [{ id: 'haiku', label: 'Haiku' }, { id: 'sonnet', label: 'Sonnet' }] },
        { id: 'codex', installed: true, signedIn: true, version: '0.180.0', models: [] },
        { id: 'antigravity', installed: true, signedIn: true, version: '1.2.0', models: [] },
      ],
    });
  });

  await page.route('**/api/summon', (r) => {
    const b = r.request().postDataJSON();
    summonLog.push(b);
    const agent = b.agent || 'claude';
    const turn = { id: `t-${summonLog.length}`, by: agent, model: b.model === 'sonnet' ? 'claude-sonnet-4-6' : 'claude-haiku-4-5', text: 'The harbour bell marks slack water before the ebb.', status: 'done' };
    const thread = {
      id: `s-bar-${summonLog.length}`,
      turns: [
        { id: `q-${summonLog.length}`, by: 'you', text: b.prompt, status: 'done' },
        turn,
      ],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId: thread.id, turnId: turn.id, agent })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: turn.text })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn })}\n\n`,
    ].join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  const openReader = async ({ w, h, theme, light, mode = 'facing', full = false }) => {
    await page.evaluate(() => document.fullscreenElement && document.exitFullscreen().catch(() => {}));
    await page.setViewportSize({ width: w, height: h });
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=${theme}&light=${light}#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    const isSpread = await page.locator('.book.turned.spread').count();
    if (mode === 'facing' && !isSpread) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.spread');
    } else if (mode === 'scrolled' && isSpread) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.scrolled [data-block]');
    }
    if (full) {
      await page.click('.read-foot button:text-is("Full")');
      await page.waitForFunction(() => document.documentElement.classList.contains('reader-full'));
    }
  };

  const snapBook = () => page.evaluate(() => {
    const col = document.querySelector('.book .column')?.getBoundingClientRect();
    const run = document.querySelector('.page-run');
    const foot = document.querySelector('.read-foot .read-n')?.textContent?.trim() || '';
    let firstBlock = null;
    if (col) {
      for (const el of document.querySelectorAll('.book .column [data-block]')) {
        if ([...el.getClientRects()].some((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > col.top + 1 && r.top < col.bottom - 1)) {
          firstBlock = el.dataset.block;
          break;
        }
      }
    }
    return { colLeft: col ? Math.round(col.left) : 0, colRight: col ? Math.round(col.right) : 0, scrollTop: Math.round(run?.scrollTop || 0), foot, firstBlock };
  });

  const measureAsk = () => page.evaluate(() => {
    const leaf = document.querySelector('.at-leaf.dl-leaf');
    const dlg = leaf ? leaf.querySelector('.dlg') : document.querySelector('.book .margin .dlg');
    const box = leaf || dlg;
    if (!box) return null;
    const br = box.getBoundingClientRect();
    const corner = document.getElementById('rail-corner');
    const cornerVisible = Boolean(corner && !corner.hidden && getComputedStyle(corner).display !== 'none' && getComputedStyle(corner).visibility !== 'hidden' && corner.getBoundingClientRect().width > 0);
    const cr = cornerVisible ? corner.getBoundingClientRect() : null;
    const overlapsCorner = Boolean(cr && br.left < cr.right - 1 && br.right > cr.left + 1 && br.top < cr.bottom - 1 && br.bottom > cr.top + 1);
    const head = leaf?.querySelector(':scope > .lf-head');
    const hr = head?.getBoundingClientRect() || null;
    const lineR = dlg?.querySelector('.dl-line')?.getBoundingClientRect() || null;
    const sendR = dlg?.querySelector('.dl-send')?.getBoundingClientRect() || null;
    const closeR = (leaf ? leaf.querySelector('.lf-close') : dlg?.querySelector('.dl-close'))?.getBoundingClientRect() || null;
    const foot = document.querySelector('.reading-host > .read-foot:not([hidden])')?.getBoundingClientRect() || null;
    const overlapsFoot = Boolean(foot && foot.height > 0 && br.bottom > foot.top + 1);
    const col = document.querySelector('.book .column')?.getBoundingClientRect();
    const isSpread = Boolean(document.querySelector('.book.turned.spread'));
    const host = document.querySelector('.reading-host.turning')?.getBoundingClientRect();
    const mid = host ? host.left + host.width / 2 : 0;
    const allRects = col ? [...document.querySelectorAll('.book .column [data-block], .book .column .text-head')]
      .flatMap((b) => [...b.getClientRects()])
      .filter((r) => r.width > 8 && r.height > 6 && r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > col.top + 1 && r.top < col.bottom - 1) : [];
    const hit = (r) => br.left < r.right - 1 && br.right > r.left + 1 && br.top < r.bottom - 1 && br.bottom > r.top + 1;
    const coversAny = allRects.some(hit);
    const askedRect = [...document.querySelectorAll('.book .asked')].flatMap((el) => [...el.getClientRects()]).find((r) => r.width > 2 && r.height > 2) || null;
    const askedOnLeft = isSpread && askedRect ? (askedRect.left + askedRect.right) / 2 < mid : true;
    const anchoredRects = isSpread
      ? allRects.filter((r) => (askedOnLeft ? (r.left + r.right) / 2 < mid : (r.left + r.right) / 2 >= mid))
      : allRects;
    const coversAnchoredPage = anchoredRects.some(hit);
    const leftRects = isSpread ? allRects.filter((r) => (r.left + r.right) / 2 < mid) : allRects;
    const rightRects = isSpread ? allRects.filter((r) => (r.left + r.right) / 2 >= mid) : allRects;
    const edgeLeft = leftRects.length ? Math.min(...leftRects.map((r) => r.left)) : null;
    const edgeRight = rightRects.length ? Math.max(...rightRects.map((r) => r.right)) : null;
    const leftMarginW = edgeLeft != null ? Math.round(edgeLeft - 10 - 12) : 0;
    const rightMarginW = edgeRight != null ? Math.round(innerWidth - 12 - (edgeRight + 10)) : 0;
    const outerMarginW = Math.max(leftMarginW, rightMarginW);
    return {
      inLeaf: Boolean(leaf),
      side: leaf?.dataset.side || 'margin',
      width: Math.round(br.width),
      left: Math.round(br.left),
      top: Math.round(br.top),
      right: Math.round(br.right),
      bottom: Math.round(br.bottom),
      leftMarginW,
      rightMarginW,
      outerMarginW,
      peek: document.documentElement.dataset.railPeek || '',
      cornerVisible,
      overlapsCorner,
      overlapsFoot,
      coversAny,
      askedOnLeft,
      coversAnchoredPage,
      headingText: leaf?.querySelector('.dl-leaf-title')?.textContent?.trim() || '',
      headAboveLine: Boolean(hr && lineR && hr.bottom <= lineR.top + 2),
      closeAboveLine: Boolean(leaf ? (closeR && lineR && closeR.bottom <= lineR.top + 4) : true),
      sendBesideLine: Boolean(sendR && lineR && Math.abs(sendR.top - lineR.top) < 28),
      whoVisible: Boolean(dlg?.querySelector('.dl-who') && !dlg.querySelector('.dl-who').hidden),
      whoText: dlg?.querySelector('.dl-who')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      overflowsX: box.scrollWidth > box.clientWidth + 2,
    };
  });

  await runner.check('Clicking #ask in peeking left bar at 1920 and 2560 facing dismisses peek, clears #rail-corner, puts heading first, keeps readable width, and uses outer margin whenever >= 340 px', async () => {
    agentSet = 'three';
    for (const c of [
      { label: '1920 Proof night facing', w: 1920, h: 1080, theme: 'proof', light: 'night', full: false, expectMargin: false },
      { label: '1920 Mordant day facing Full', w: 1920, h: 1080, theme: 'mordant', light: 'day', full: true, expectMargin: false },
      { label: '1920 Legenda night facing', w: 1920, h: 1080, theme: 'legenda', light: 'night', full: false, expectMargin: false },
      { label: '2560x1440 Proof night facing', w: 2560, h: 1440, theme: 'proof', light: 'night', full: false, expectMargin: false },
      { label: '2560x1080 Proof night facing', w: 2560, h: 1080, theme: 'proof', light: 'night', full: false, expectMargin: true },
    ]) {
      await openReader({ ...c, mode: 'facing' });
      const before = await snapBook();
      // Peek the folded left bar and click #ask directly with the mouse.
      await page.evaluate(async () => {
        const { peekRail } = await import('/ui/js/rail.js');
        peekRail(true, { hold: true });
      });
      await page.waitForSelector('html[data-rail-peek="true"] #ask');
      await page.locator('#ask').click();
      await page.waitForSelector('.dl-leaf .dl-line:focus');

      const m = await measureAsk();
      const after = await snapBook();
      assert.equal(m.peek, '', `${c.label}: peeking left bar must dismiss on #ask click: ${JSON.stringify(m)}`);
      assert.ok(m.width >= 340 && m.width <= 420, `${c.label}: Ask card must stay at readable 340-420 px width (got ${m.width}px, outerMarginW=${m.outerMarginW}px): ${JSON.stringify(m)}`);
      if (c.expectMargin) {
        assert.ok(m.outerMarginW >= 340, `${c.label}: expected outer margin >= 340px (got ${m.outerMarginW}px): ${JSON.stringify(m)}`);
        assert.equal(m.side, 'margin', `${c.label}: outer margin (${m.outerMarginW}px >= 340px) must hold Ask beside the page: ${JSON.stringify(m)}`);
        assert.equal(m.coversAny, false, `${c.label}: must cover zero words when outer margin >= 340px: ${JSON.stringify(m)}`);
      } else if (m.outerMarginW >= 340) {
        assert.equal(m.side, 'margin', `${c.label}: outer margin (${m.outerMarginW}px >= 340px) can hold a readable card so Ask must stand in margin: ${JSON.stringify(m)}`);
        assert.equal(m.coversAny, false, `${c.label}: must cover zero words when outer margin >= 340px: ${JSON.stringify(m)}`);
      } else {
        assert.ok(['clear', 'facing'].includes(m.side), `${c.label}: outer margin (${m.outerMarginW}px < 340px) cannot hold a readable 340px card, so Ask stands on the facing page: ${JSON.stringify(m)}`);
        assert.equal(m.coversAnchoredPage, false, `${c.label}: facing-page Ask must cover zero words on the page being read: ${JSON.stringify(m)}`);
      }
      assert.equal(m.overlapsCorner, false, `${c.label}: must never overlap #rail-corner arrows: ${JSON.stringify(m)}`);
      assert.equal(m.overlapsFoot, false, `${c.label}: must stay above footer: ${JSON.stringify(m)}`);
      assert.equal(m.headingText, 'Ask', `${c.label}: must show Ask heading: ${JSON.stringify(m)}`);
      assert.equal(m.headAboveLine, true, `${c.label}: heading must stand above writing line: ${JSON.stringify(m)}`);
      assert.equal(m.closeAboveLine, true, `${c.label}: close button must sit in heading above writing line: ${JSON.stringify(m)}`);
      assert.equal(m.sendBesideLine, true, `${c.label}: Ask send button stands beside writing line: ${JSON.stringify(m)}`);
      assert.equal(m.overflowsX, false, `${c.label}: composer must not overflow horizontally: ${JSON.stringify(m)}`);
      assert.deepEqual(after, before, `${c.label}: page must not lay out again when Ask opens`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dl-leaf', { state: 'detached' });
    }
  });

  await runner.check('1280x800 facing pages (folded & Full, Proof/Mordant/Legenda): uses centered facing-page leaf with heading first, clears #rail-corner, zero re-layout', async () => {
    agentSet = 'three';
    for (const c of [
      { label: '1280 Mordant day facing', theme: 'mordant', light: 'day', full: false },
      { label: '1280 Proof night facing', theme: 'proof', light: 'night', full: false },
      { label: '1280 Legenda night facing Full', theme: 'legenda', light: 'night', full: true },
    ]) {
      await openReader({ w: 1280, h: 800, mode: 'facing', ...c });
      const before = await snapBook();
      await page.evaluate(async () => {
        const { peekRail } = await import('/ui/js/rail.js');
        peekRail(true, { hold: true });
      });
      await page.waitForSelector('html[data-rail-peek="true"] #ask');
      await page.locator('#ask').click();
      await page.waitForSelector('.dl-leaf .dl-line:focus');

      const m = await measureAsk();
      const after = await snapBook();
      assert.equal(m.peek, '', `${c.label}: peek dismissed`);
      assert.ok(['clear', 'facing'].includes(m.side), `${c.label}: no free margin -> uses clear/facing leaf: ${JSON.stringify(m)}`);
      assert.equal(m.coversAnchoredPage, false, `${c.label}: must cover zero words on the page being read: ${JSON.stringify(m)}`);
      assert.equal(m.overlapsCorner, false, `${c.label}: must clear #rail-corner: ${JSON.stringify(m)}`);
      assert.equal(m.overlapsFoot, false, `${c.label}: must clear footer: ${JSON.stringify(m)}`);
      assert.equal(m.headingText, 'Ask', `${c.label}: heading says Ask`);
      assert.equal(m.headAboveLine, true, `${c.label}: heading above writing line`);
      assert.ok(m.width >= 320, `${c.label}: facing leaf must be wide enough to read an answer in (${m.width}px)`);
      assert.deepEqual(after, before, `${c.label}: opening Ask must not lay out the book again`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dl-leaf', { state: 'detached' });

      // Turn to a full two-page spread (prose on both left and right pages): Ask stands on the right facing page off left prose.
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);
      const before2 = await snapBook();
      await page.keyboard.press('Alt+a');
      await page.waitForSelector('.dl-leaf .dl-line:focus');
      const m2 = await measureAsk();
      const after2 = await snapBook();
      assert.equal(m2.askedOnLeft, true, `${c.label} spread 2: anchored on left page`);
      assert.equal(m2.side, 'facing', `${c.label} spread 2: full spread uses facing page leaf: ${JSON.stringify(m2)}`);
      assert.ok(m2.top <= 90, `${c.label} spread 2: facing-page Ask stands near top of facing page (off middle prose), got top=${m2.top}`);
      assert.equal(m2.coversAnchoredPage, false, `${c.label} spread 2: covers zero words on the left page being read: ${JSON.stringify(m2)}`);
      assert.equal(m2.overlapsCorner, false, `${c.label} spread 2: clears #rail-corner: ${JSON.stringify(m2)}`);
      assert.deepEqual(after2, before2, `${c.label} spread 2: zero re-layout`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dl-leaf', { state: 'detached' });
    }
  });

  await runner.check('Scrolled reading (1280x800 and 1920x1080, Full off & on): Ask clears #rail-corner even near the top, covers zero prose in wide margins, and never shifts scroll', async () => {
    agentSet = 'three';
    for (const c of [
      { label: '1920 Proof night scrolled', w: 1920, h: 1080, theme: 'proof', light: 'night', full: false },
      { label: '1920 Proof night scrolled Full', w: 1920, h: 1080, theme: 'proof', light: 'night', full: true },
      { label: '1280 Mordant day scrolled', w: 1280, h: 800, theme: 'mordant', light: 'day', full: false },
      { label: '1280 Legenda night scrolled', w: 1280, h: 800, theme: 'legenda', light: 'night', full: false },
    ]) {
      await openReader({ ...c, mode: 'scrolled' });
      // Scroll partway down so a paragraph stands right at the top of the viewport (worst case for #rail-corner).
      await page.evaluate(() => {
        const run = document.querySelector('.page-run');
        if (run) run.scrollTop = 480;
      });
      await page.waitForTimeout(100);
      const before = await snapBook();
      await page.keyboard.press('Alt+a');
      await page.waitForSelector('.dlg .dl-line:focus');

      const m = await measureAsk();
      const after = await snapBook();
      assert.ok(m, `${c.label}: Ask opened`);
      assert.equal(m.overlapsCorner, false, `${c.label}: scrolled Ask must never overlap #rail-corner: ${JSON.stringify(m)}`);
      assert.equal(m.overlapsFoot, false, `${c.label}: scrolled Ask must clear footer: ${JSON.stringify(m)}`);
      assert.equal(m.coversAny, false, `${c.label}: scrolled Ask in free margin covers zero prose: ${JSON.stringify(m)}`);
      assert.equal(m.overflowsX, false, `${c.label}: scrolled Ask does not overflow horizontally: ${JSON.stringify(m)}`);
      assert.equal(Math.abs(after.scrollTop - before.scrollTop) <= 4, true, `${c.label}: scroll position unchanged (${before.scrollTop} -> ${after.scrollTop})`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
    }
  });

  await runner.check('With one agent installed, Ask names both the agent and the model and lets you change the model as with three', async () => {
    agentSet = 'one';
    summonLog.length = 0;
    await openReader({ w: 1920, h: 1080, theme: 'proof', light: 'night', mode: 'facing', full: false });
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');

    const initial = await measureAsk();
    assert.equal(initial.whoVisible, true, `One installed agent must show agent+model row: ${JSON.stringify(initial)}`);
    assert.match(initial.whoText, /Claude Code.*Alexandria chooses/, `Must name both agent and model: ${initial.whoText}`);
    assert.equal(initial.overflowsX, false, `Single agent+model label must fit narrow margin without horizontal overflow: ${JSON.stringify(initial)}`);

    // Click the agent button -> model list opens inline inside the leaf (never over book text).
    await page.locator('.dl-leaf .dl-who [data-agent="claude"]').click();
    await page.waitForSelector('.dl-leaf .mdl-list.is-inline');
    const opts = await page.locator('.dl-leaf .mdl-list .mdl-opt .mdl-label').allTextContents();
    assert.deepEqual(opts, ['Alexandria chooses', 'As in Claude Code', 'Haiku', 'Sonnet', 'Opus', 'Another model…']);

    // Choose Sonnet -> label updates to "Claude Code · Sonnet" and sending uses model: 'sonnet'.
    await page.locator('.dl-leaf .mdl-list .mdl-opt', { hasText: 'Sonnet' }).click();
    await page.waitForSelector('.mdl-list', { state: 'detached' });
    const afterPick = await page.locator('.dl-leaf .dl-who [data-agent="claude"]').textContent();
    assert.match(afterPick, /Claude Code.*Sonnet/, `Selected model must show beside agent name: ${afterPick}`);

    await page.fill('.dl-leaf .dl-line', 'What marks slack water?');
    await page.locator('.dl-leaf .dl-send').click();
    await page.waitForSelector('.dl-leaf .dl-a .ans-body');
    assert.equal(summonLog.length, 1);
    assert.equal(summonLog[0].agent, 'claude');
    assert.equal(summonLog[0].model, 'sonnet');
    const sigText = await page.locator('.dl-leaf .dl-a .who').textContent();
    assert.equal(sigText.trim(), 'Claude Code · Sonnet 4.6');
  });

  await runner.check('No console or page errors', () => {
    assert.deepEqual(errors, [], `Page errors: ${errors.join('; ')}`);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
