#!/usr/bin/env node
// Regression suite for the 8 Ask & Explain walk findings:
// 1. Esc puts a running Ask card away without stopping it; only Stop stops, and shows "Stopped." at once.
// 2. Facing pages: an answer (Ask or Explain) arriving after you turned the page shows "Claude Code answered. Show" and Show turns back to it.
// 3. Facing pages 1920x1080: explanation left in the margin (.ex-sign) has readable width (not a ~110px strip) clear of turner & prose.
// 4. Mordant 1280x800 facing pages: Explain on words near the top of the right page opens under those words on the right page, never over the left page.
// 5. After a reply, folded earlier exchange looks clearly clickable, and "Open out" opens every exchange.
// 6. Action row under an answer separates buttons cleanly with spacing and subtle underlines.
// 7. Proof and Fairsheet margin cards never print "inferred" in their header ::after.
// 8. Double-clicking Explain asks once and keeps the card open.
// Uses stand-in / mocked agents only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { held } from './helpers/team.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-walk-ask-explain-'));
let srv = null;
let browser = null;

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const body = Array.from({ length: 48 }, (_, i) =>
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

  const bodyB = Array.from({ length: 32 }, (_, i) =>
    `Sounding ${i + 1}: A slow southern swell lifted the lead line past the brass rudder post while the navigator checked the depth against the faded chart on the cabin table.`,
  );
  const { work: workB } = await importEpubApi(
    base,
    createSampleEpub({ title: 'Southern Soundings', author: 'E. Mercer', chapters: [{ title: 'First Watch', body: bodyB }] }),
    'southern-soundings.epub',
    srv.token,
  );
  const metaB = await (await fetch(`${base}/api/works/${workB.id}`, { headers })).json();
  const textIdB = metaB.texts?.[0]?.id || workB.id;

  let calls = [];
  let hold = null;
  setConversationRunner(async (call) => {
    calls.push(call);
    const mine = hold;
    const stopped = new Promise((_, no) => call.signal?.addEventListener('abort', () => no(new Error('Stopped.')), { once: true }));
    stopped.catch(() => {});
    if (mine) await Promise.race([mine.wait(), stopped]);
    call.onDelta(`Answer #${calls.length}: The double stroke of the harbour bell marks slack water before the ebb tide.`);
  });

  const mockAgents = [
    { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
    { id: 'codex', installed: true, signedIn: true, version: '0.180.0' },
  ];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(patient(12000));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: mockAgents }));

  const openFacing = async ({ w, h, theme, light }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=${theme}&light=${light}#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (!(await page.locator('.book.turned.spread').count())) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.spread');
      await page.waitForTimeout(150);
    }
  };

  const selectBlockText = async (predicateFn) => {
    return page.evaluate((predSrc) => {
      const pred = eval(`(${predSrc})`);
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const host = document.querySelector('.reading-host.turning')?.getBoundingClientRect() || col;
      const mid = host.left + host.width / 2;
      const blocks = [...document.querySelectorAll('.book .column [data-block]')];
      for (const blk of blocks) {
        const rects = [...blk.getClientRects()].filter((r) => r.width > 12 && r.height > 8 && r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > col.top + 1 && r.top < col.bottom - 1);
        if (!rects.length) continue;
        if (!pred(rects[0], mid, host)) continue;
        const walk = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
        let node = null;
        while (walk.nextNode()) {
          if (!walk.currentNode.parentElement?.closest('.pn') && walk.currentNode.nodeValue.trim().length > 25) {
            node = walk.currentNode;
            break;
          }
        }
        if (!node) continue;
        const r = document.createRange();
        r.setStart(node, 4);
        r.setEnd(node, Math.min(node.length, 44));
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
        blk.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        const br = r.getBoundingClientRect();
        return { block: blk.dataset.block, left: Math.round(br.left), top: Math.round(br.top), right: Math.round(br.right), bottom: Math.round(br.bottom), mid: Math.round(mid) };
      }
      return null;
    }, predicateFn.toString());
  };

  const openScrolled = async ({ w, h, theme, light }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=${theme}&light=${light}#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (await page.locator('.book.turned.spread').count()) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.scrolled [data-block]');
    }
  };

  await runner.check('0 (first): Unified readable card placement (340-420px) for Explain, Ask, Dictionary & Note leaf across 1280/1920/2560, facing & scrolled, left/right, top/mid/foot', async () => {
    const inspectOpenLeaf = async (sel, anc, expectSide) => {
      const info = await page.evaluate(({ s, a }) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const lr = el.getBoundingClientRect();
        const col = document.querySelector('.book .column')?.getBoundingClientRect();
        const host = document.querySelector('.reading-host.turning')?.getBoundingClientRect();
        const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
        const mid = host ? host.left + host.width / 2 : 0;
        const overlapsAnc = a ? (lr.left < a.right - 1 && lr.right > a.left + 1 && lr.top < a.bottom - 1 && lr.bottom > a.top + 1) : false;
        const ancOnLeft = host && a ? (a.left + a.right) / 2 < mid : null;
        const coversAncPage = host && a
          ? (ancOnLeft ? lr.left < mid - 1 : lr.right > mid + 1)
          : false;
        const proseRects = col
          ? [...document.querySelectorAll('.book .column [data-block], .book .column .text-head')]
              .flatMap((b) => [...b.getClientRects()])
              .filter((r) => r.width > 8 && r.height > 6 && r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > col.top + 1 && r.top < col.bottom - 1)
          : [];
        const coversAnyProse = proseRects.some((r) => lr.left < r.right - 1 && lr.right > r.left + 1 && lr.top < r.bottom - 1 && lr.bottom > r.top + 1);
        const ways = document.getElementById('ways') || document.getElementById('rail-edge');
        const wr = ways && !ways.hidden ? ways.getBoundingClientRect() : null;
        const overlapsWays = wr && wr.width > 0 ? (lr.left < wr.right - 1 && lr.right > wr.left + 1 && lr.top < wr.bottom - 1 && lr.bottom > wr.top + 1) : false;
        return {
          side: el.dataset.side,
          narrow: el.classList.contains('is-narrow'),
          width: Math.round(lr.width),
          height: Math.round(lr.height),
          left: Math.round(lr.left),
          top: Math.round(lr.top),
          right: Math.round(lr.right),
          bottom: Math.round(lr.bottom),
          footTop: foot ? Math.round(foot.top) : innerHeight,
          inViewport: lr.left >= 0 && lr.right <= innerWidth + 1 && lr.top >= 0 && lr.bottom <= (foot ? foot.top + 2 : innerHeight + 1),
          overlapsAnc,
          coversAncPage,
          coversAnyProse,
          overlapsWays,
          colLeft: col ? Math.round(col.left) : 0,
          colWidth: col ? Math.round(col.width) : 0,
        };
      }, { s: sel, a: anc });
      assert.ok(info, `Expected visible leaf ${sel}`);
      assert.ok(info.width >= 336 && info.width <= 424, `Card width must be 340-420px (${expectSide}): ${JSON.stringify(info)}`);
      assert.equal(info.narrow, false, `Card must never be squeezed into is-narrow (${expectSide}): ${JSON.stringify(info)}`);
      assert.equal(info.inViewport, true, `Card must stay inside viewport & above foot (${expectSide}): ${JSON.stringify(info)}`);
      assert.equal(info.overlapsAnc, false, `Card must never cover its chosen sentence (${expectSide}): ${JSON.stringify(info)}`);
      assert.equal(info.overlapsWays, false, `Card must stay clear of top-left controls (${expectSide}): ${JSON.stringify(info)}`);
      return info;
    };

    // (a) 1920x1080 facing pages (Proof day, type 20 — the owner's reading setup):
    // Left & right pages, top, middle, and foot -> 340-420px on facing page / free space, zero relayout, never squeezed to 216px!
    await openFacing({ w: 1920, h: 1080, theme: 'proof', light: 'day' });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);
    hold = null;
    calls = [];
    const colBefore = await page.evaluate(() => {
      const r = document.querySelector('.book .column').getBoundingClientRect();
      return { left: Math.round(r.left), width: Math.round(r.width) };
    });

    const zones = [
      ['1920 facing left top', (r, mid) => r.left < mid && r.top < 280],
      ['1920 facing left mid', (r, mid, host) => r.left < mid && r.top >= 280 && r.top <= host.height - 280],
      ['1920 facing left foot', (r, mid, host) => r.left < mid && r.bottom > host.height - 320],
      ['1920 facing right top', (r, mid) => r.left >= mid && r.top < 280],
      ['1920 facing right foot', (r, mid, host) => r.left >= mid && r.bottom > host.height - 320],
    ];
    for (const [label, pred] of zones) {
      const sel = await selectBlockText(pred);
      assert.ok(sel, `Selected words for ${label}`);
      await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
      await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
      await page.waitForSelector('.ex-leaf .ex-turn');
      const info = await inspectOpenLeaf('.ex-leaf', sel, label);
      assert.ok(['facing', 'clear'].includes(info.side), `${label} must stand on facing page or free space (not 216px margin): ${JSON.stringify(info)}`);
      assert.equal(info.coversAncPage, false, `${label} must keep the page being read unobstructed: ${JSON.stringify(info)}`);
      assert.equal(info.colLeft, colBefore.left, `${label} must never lay the book out again`);
      assert.equal(info.colWidth, colBefore.width, `${label} must never narrow the book column`);
      // Check Explain action links (direct children of .ex-acts, excluding the follow-up Send button below) sit on one row.
      const actsStacked = await page.evaluate(() => {
        const btns = [...document.querySelectorAll('.ex-leaf .ex-acts > button:not([hidden])')].filter((b) => b.getBoundingClientRect().width > 0);
        if (btns.length < 2) return false;
        const tops = btns.map((b) => Math.round(b.getBoundingClientRect().top));
        return Math.max(...tops) - Math.min(...tops) > 8;
      });
      assert.equal(actsStacked, false, `${label}: Explain action links must not stack vertically at 380px`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.ex-leaf', { state: 'detached' });
    }

    // (b) 2560x1440 facing pages at type size 18 (outer margin >= 340px): Explain stands in outer margin at 340-420px covering zero prose on either page!
    await openFacing({ w: 2560, h: 1440, theme: 'proof', light: 'night' });
    await page.evaluate(async () => {
      window.AX?.store?.set('type', { ...window.AX.store.get('type', {}), size: 18, ownSize: true, turned: true }, { immediate: true });
      await window.AX?.store?.settled?.();
    });
    await page.goto(`${base}/ui/index.html?theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned.spread [data-block]');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);
    for (const [label, pred] of [
      ['2560 facing left', (r, mid) => r.left < mid && r.top > 180],
      ['2560 facing right', (r, mid) => r.left >= mid && r.top > 180],
    ]) {
      const sel = await selectBlockText(pred);
      assert.ok(sel, `Selected words for ${label}`);
      await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
      await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
      await page.waitForSelector('.ex-leaf .ex-turn');
      const info = await inspectOpenLeaf('.ex-leaf', sel, label);
      assert.equal(info.side, 'margin', `${label} (>= 340px outer margin) must stand in outer margin: ${JSON.stringify(info)}`);
      assert.equal(info.coversAnyProse, false, `${label} outer margin card must cover zero prose on either page: ${JSON.stringify(info)}`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.ex-leaf', { state: 'detached' });
    }

    // (c) 1280x800 facing pages (Mordant day): Note leaf (user note beside page) uses the SAME unified placement function!
    await openFacing({ w: 1280, h: 800, theme: 'mordant', light: 'day' });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);
    const noteSel = await selectBlockText((r, mid) => r.left >= mid && r.top < 260);
    assert.ok(noteSel, 'Selected words on right page at 1280 for Note leaf');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
    await page.locator('.selbar:not([hidden]) button:text-is("Note")').click();
    await page.waitForSelector('.reference-leaf .nt');
    const noteInfo = await inspectOpenLeaf('.reference-leaf', noteSel, '1280 facing right Note leaf');
    assert.ok(['facing', 'clear'].includes(noteInfo.side), `1280 facing Note leaf uses unified facing/clear placement: ${JSON.stringify(noteInfo)}`);
    assert.equal(noteInfo.coversAncPage, false, `1280 facing Note leaf keeps the right page unobstructed: ${JSON.stringify(noteInfo)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.reference-leaf', { state: 'detached' });

    // (d) Scrolled reading at 1920x1080 (margin >= 340px -> outer margin) and 1280x800 (margin < 340px -> below at top, above at foot).
    await openScrolled({ w: 1920, h: 1080, theme: 'proof', light: 'day' });
    const sc1920Sel = await selectBlockText((r) => r.top > 120 && r.top < 760);
    assert.ok(sc1920Sel, 'Selected words in 1920 scrolled');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    const sc1920Info = await inspectOpenLeaf('.qk-leaf', sc1920Sel, '1920 scrolled Quick Ask');
    assert.equal(sc1920Info.side, 'margin', `1920 scrolled Quick Ask stands in wide outer margin: ${JSON.stringify(sc1920Info)}`);
    assert.equal(sc1920Info.coversAnyProse, false, `1920 scrolled Quick Ask covers zero prose: ${JSON.stringify(sc1920Info)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    await openScrolled({ w: 1280, h: 800, theme: 'mordant', light: 'day' });
    await page.evaluate(() => {
      const sc = document.querySelector('.scroller, .page-run');
      if (sc) sc.scrollTop = 650;
    });
    await page.waitForTimeout(120);
    const scTopSel = await selectBlockText((r) => r.top > 40 && r.top < 260);
    assert.ok(scTopSel, 'Selected top words in 1280 scrolled');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    const scTopInfo = await inspectOpenLeaf('.qk-leaf', scTopSel, '1280 scrolled top');
    assert.equal(scTopInfo.side, 'below', `1280 scrolled top places card below words: ${JSON.stringify(scTopInfo)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    await page.evaluate(() => {
      const sc = document.querySelector('.scroller, .page-run');
      const blk = document.querySelectorAll('.book .column [data-block]')[10];
      if (sc && blk) sc.scrollTop += Math.round(blk.getBoundingClientRect().top - 700);
    });
    await page.waitForTimeout(80);
    const scFootSel = await selectBlockText((r) => r.top > 665 && r.top < 735);
    assert.ok(scFootSel, 'Selected foot words in 1280 scrolled');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    const scFootInfo = await inspectOpenLeaf('.qk-leaf', scFootSel, '1280 scrolled foot');
    assert.equal(scFootInfo.side, 'above', `1280 scrolled foot places card above words: ${JSON.stringify(scFootInfo)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
  });

  await runner.check('1 & 7: Facing pages Esc closes without stopping; Stop says "Stopped." at once; Proof and Fairsheet drop "inferred"', async () => {
    await openFacing({ w: 1920, height: 1080, h: 1080, theme: 'proof', light: 'night' });
    hold = held();
    calls = [];
    await page.keyboard.press('j');
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.locator('.dl-leaf .dl-line').fill('Why does the bell sound twice?');
    await page.locator('.dl-leaf .dl-line').press('Enter');
    await page.waitForSelector('.dl-leaf .dl-foot button:has-text("Stop")');
    await waitForCondition(() => calls.length === 1, 'Ask did not start');

    // Esc puts the leaf away while the answer continues in the margin.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
    assert.equal(calls[0].signal.aborted, false, 'Esc must NOT stop a running Ask question');

    // Margin card header in Proof must NOT append "inferred" via ::after,
    // yet must still carry a distinct non-word mark for inferred agent cards.
    await page.waitForSelector('.book .margin .gloss.mk-inferred .who');
    const inferredProof = await page.evaluate(() => {
      const card = document.querySelector('.book .margin .gloss.mk-inferred');
      const who = card.querySelector('.who');
      const cs = getComputedStyle(who, '::after');
      const on = {
        content: cs.content,
        width: parseFloat(cs.width) || 0,
        height: parseFloat(cs.height) || 0,
        border: cs.borderTopStyle,
      };
      card.classList.remove('mk-inferred');
      const offContent = getComputedStyle(who, '::after').content;
      card.classList.add('mk-inferred');
      return { on, offContent };
    });
    assert.ok(!/inferred/i.test(inferredProof.on.content), `Proof margin card must not show INFERRED: ${JSON.stringify(inferredProof)}`);
    assert.equal(inferredProof.on.content, '""', `Proof inferred mark must carry no word: ${JSON.stringify(inferredProof)}`);
    assert.ok(inferredProof.on.width >= 4 && inferredProof.on.height >= 4 && inferredProof.on.border !== 'none', `Proof inferred mark must show a distinct visible mark: ${JSON.stringify(inferredProof)}`);
    assert.equal(inferredProof.offContent, 'none', `Proof surely placed mark must not show the inferred ring: ${JSON.stringify(inferredProof)}`);

    // Fairsheet also drops the word "inferred".
    const inferredFairsheet = await page.evaluate(() => {
      const root = document.documentElement;
      const was = root.dataset.theme;
      root.dataset.theme = 'fairsheet';
      const who = document.querySelector('.book .margin .gloss.mk-inferred .who');
      const content = who ? getComputedStyle(who, '::after').content : '';
      root.dataset.theme = was;
      return content;
    });
    assert.ok(!/inferred/i.test(inferredFairsheet), `Fairsheet margin card must not print "inferred": ${JSON.stringify(inferredFairsheet)}`);

    // Let the answer finish into the margin card.
    hold.go();
    await page.waitForFunction(() => /double stroke/i.test(document.querySelector('.book .margin .gloss')?.innerText || ''));

    // Start a second question and press Stop -> open card immediately shows "Stopped."
    await page.locator('.book .margin .gloss .gloss-toggle').first().click();
    await page.waitForSelector('.dl-leaf .dl-line');
    hold = held();
    calls = [];
    await page.locator('.dl-leaf .dl-line').fill('Stop me right away');
    await page.locator('.dl-leaf .dl-line').press('Enter');
    await page.waitForSelector('.dl-leaf .dl-foot button:has-text("Stop")');
    await waitForCondition(() => calls.length === 1, 'Second Ask did not start');
    await page.locator('.dl-leaf .dl-foot button:has-text("Stop")').click();
    await waitForCondition(() => calls[0].signal.aborted, 'Stop must abort the run');
    await page.waitForSelector('.dl-leaf .dl-stopped');
    assert.match((await page.locator('.dl-leaf .dl-stopped').textContent()) || '', /Stopped\./);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
  });

  await runner.check('2: Facing pages answer (Ask & Explain) arriving after turning the page announces "Claude Code answered. Show" and Show turns back to it', async () => {
    await openFacing({ w: 1920, h: 1080, theme: 'proof', light: 'night' });
    const spread1Foot = await page.locator('.read-foot .read-n').innerText();

    // 2a. Ask on spread 1, turn to spread 2 while streaming -> answer arrives -> toast + Show turns back to spread 1.
    hold = held();
    calls = [];
    await page.keyboard.press('j');
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.locator('.dl-leaf .dl-line').fill('Question before turn');
    await page.locator('.dl-leaf .dl-line').press('Enter');
    await waitForCondition(() => calls.length === 1, 'Ask did not start');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((f1) => (document.querySelector('.read-foot .read-n')?.innerText || '') !== f1, spread1Foot);
    hold.go();
    await page.waitForSelector('#toast:not([hidden]) button:text-is("Show")');
    assert.match(await page.locator('#toast').innerText(), /Claude Code answered\./);
    await page.locator('#toast button:text-is("Show")').click();
    await page.waitForSelector('.dl-leaf .dl-a .ans-body');
    assert.equal(await page.locator('.read-foot .read-n').innerText(), spread1Foot, 'Show must turn back to the Ask spread');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    // 2b. Explain on spread 1, turn to spread 2 while streaming -> answer arrives -> toast + Show turns back to spread 1.
    hold = held();
    calls = [];
    await page.keyboard.press('j');
    await page.keyboard.press('e');
    await waitForCondition(() => calls.length === 1, 'Explain did not start');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((f1) => (document.querySelector('.read-foot .read-n')?.innerText || '') !== f1, spread1Foot);
    hold.go();
    await page.waitForSelector('#toast:not([hidden]) button:text-is("Show")');
    assert.match(await page.locator('#toast').innerText(), /Claude Code answered\./);
    await page.locator('#toast button:text-is("Show")').click();
    await page.waitForSelector('.ex-leaf .ex-turn');
    assert.equal(await page.locator('.read-foot .read-n').innerText(), spread1Foot, 'Show must turn back to the Explain spread');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });

    // 2c. Going to another book before the answer arrives: jumpTo returns false for a foreign chapter,
    // and clicking "Show" opens Book A cleanly (title + prose match Book A, never Book B's title over Book A's prose).
    for (const kind of ['ask', 'explain']) {
      await openFacing({ w: 1920, h: 1080, theme: 'proof', light: 'night' });
      hold = held();
      calls = [];
      if (kind === 'ask') {
        await page.keyboard.press('j');
        await page.keyboard.press('a');
        await page.waitForSelector('.dl-leaf .dl-line:focus');
        await page.locator('.dl-leaf .dl-line').fill('Cross-book Show question');
        await page.locator('.dl-leaf .dl-line').press('Enter');
      } else {
        const selA = await selectBlockText((r, mid) => r.left < mid && r.top > 280);
        assert.ok(selA, 'Selected fresh Book A passage for cross-book Explain');
        await page.keyboard.press('e');
      }
      await waitForCondition(() => calls.length === 1, `${kind} did not start`);
      await page.keyboard.press('Escape');
      await page.waitForSelector(kind === 'ask' ? '.dl-leaf' : '.ex-leaf', { state: 'detached' });

      // Navigate to Book B while the answer is still running.
      await page.evaluate((idB) => { window.AX.go(`#reader/${idB}`); }, textIdB);
      await page.waitForFunction(() => /Southern Soundings/i.test(document.querySelector('.read-foot .read-book')?.textContent || ''));
      await page.waitForFunction(() => /southern swell/i.test((document.querySelector('.book .column')?.innerText || '').replace(/\u00ad/g, '')));

      // Direct contract check: Reader.jumpTo must return false for a chapter belonging to another book.
      const foreignJump = await page.evaluate(async (idA) => {
        const place = window.AX?.state?.place;
        if (!place?.jumpTo) return 'missing';
        return await place.jumpTo({ textId: idA });
      }, textId);
      assert.equal(foreignJump, false, `jumpTo must return false for another book's chapter (${kind})`);

      // Release Book A's answer and click Show -> switches cleanly back to Book A and opens its card.
      hold.go();
      await page.waitForSelector('#toast:not([hidden]) button:text-is("Show")');
      await page.locator('#toast button:text-is("Show")').click();
      await page.waitForSelector(kind === 'ask' ? '.dl-leaf .dl-a .ans-body' : '.ex-leaf .ex-turn');
      const landed = await page.evaluate(() => ({
        bookTitle: document.querySelector('.read-foot .read-book')?.textContent?.trim() || '',
        prose: (document.querySelector('.book .column')?.innerText || '').replace(/\u00ad/g, '').slice(0, 260),
      }));
      assert.match(landed.bookTitle, /The Northern Watch/i, `Show (${kind}) must switch reader title to Book A, got ${JSON.stringify(landed)}`);
      assert.match(landed.prose, /harbour bell/i, `Show (${kind}) must display Book A's prose, got ${JSON.stringify(landed)}`);
      await page.keyboard.press('Escape');
      await page.waitForSelector(kind === 'ask' ? '.dl-leaf' : '.ex-leaf', { state: 'detached' });
    }
  });

  await runner.check('3 & 8: Facing pages 1920x1080: margin .ex-sign is readable (>= 165px, clear of turner & prose); double-clicking Explain asks once and stays open', async () => {
    await openFacing({ w: 1920, h: 1080, theme: 'proof', light: 'night' });
    // Turn to spread 3 so no earlier check has saved an Explain on these passages.
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);
    hold = null;
    calls = [];
    const sel = await selectBlockText((r, mid) => r.left < mid && r.top > 180);
    assert.ok(sel, 'Selected left-page passage');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    // Double-click Explain button directly!
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').dblclick();
    await page.waitForSelector('.ex-leaf .ex-turn');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.ex-leaf').count(), 1, 'Double-clicking Explain must keep the Explain leaf open');
    assert.equal(calls.length, 1, 'Double-clicking Explain must ask only once');

    // Close Explain -> .ex-sign in left margin must be >= 165px wide (not a ~110px strip) and clear of 24px turner & prose.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => [...document.querySelectorAll('.book .margin .ex-sign')].some((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 10 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    }));
    const signInfo = await page.evaluate(() => {
      const sign = [...document.querySelectorAll('.book .margin .ex-sign')].reverse().find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 10 && r.height > 10 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      });
      const r = sign.getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const blkRects = [...document.querySelectorAll('.book .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((b) => b.width > 8 && b.height > 6 && b.right > col.left + 1 && b.left < col.right - 1);
      const overlapsProse = blkRects.some((b) => r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1);
      return { width: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right), overlapsProse, id: sign.dataset.explain || '' };
    });
    assert.ok(signInfo.width >= 165, `1920 facing margin .ex-sign must be readable (>= 165px), got ${JSON.stringify(signInfo)}`);
    assert.ok(signInfo.left >= 24, `1920 facing .ex-sign must clear 24px turner strip: ${JSON.stringify(signInfo)}`);
    assert.equal(signInfo.overlapsProse, false, `1920 facing .ex-sign must not overlap prose: ${JSON.stringify(signInfo)}`);

    // Double-clicking .ex-sign also keeps the reopened Explain card open.
    const signBtn = signInfo.id
      ? page.locator(`.book .margin .ex-sign[data-explain="${signInfo.id}"] .ex-sign-btn`).last()
      : page.locator('.book .margin .ex-sign .ex-sign-btn').last();
    await signBtn.dblclick();
    await page.waitForSelector('.ex-leaf .ex-turn');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.ex-leaf').count(), 1, 'Double-clicking .ex-sign must keep Explain open');
    await page.keyboard.press('Escape');
  });

  await runner.check('4: Mordant 1280x800 facing pages: Explain on words near top of right page stands at readable width (340-420px) on facing page, clear of top-left arrows and right page', async () => {
    await openFacing({ w: 1280, h: 800, theme: 'mordant', light: 'day' });
    // Turn to spread 2 so both left and right pages are full of prose.
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(180);
    hold = null;
    calls = [];
    const sel = await selectBlockText((r, mid) => r.left >= mid && r.top < 260);
    assert.ok(sel, 'Selected words near top of right page');
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-turn');

    const pos = await page.evaluate(() => {
      const leaf = document.querySelector('.ex-leaf');
      const lr = leaf.getBoundingClientRect();
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const ways = document.getElementById('ways') || document.getElementById('rail-edge');
      const wr = ways && !ways.hidden ? ways.getBoundingClientRect() : null;
      const overlapsWays = wr && wr.width > 0 ? (lr.left < wr.right - 1 && lr.right > wr.left + 1 && lr.top < wr.bottom - 1 && lr.bottom > wr.top + 1) : false;
      return { side: leaf.dataset.side, width: Math.round(lr.width), left: Math.round(lr.left), top: Math.round(lr.top), right: Math.round(lr.right), mid: Math.round(mid), overlapsWays };
    });
    assert.ok(pos.width >= 336 && pos.width <= 424, `Explain at 1280 facing must be 340-420px wide: ${JSON.stringify(pos)}`);
    assert.ok(['facing', 'clear'].includes(pos.side), `Explain at 1280 facing stands on facing page or free space: ${JSON.stringify(pos)}`);
    assert.ok(pos.right <= pos.mid + 2, `Explain for top-right words keeps the right page unobstructed: ${JSON.stringify(pos)}`);
    assert.equal(pos.overlapsWays, false, `Explain on left facing page must stay clear of top-left controls: ${JSON.stringify(pos)}`);
    await page.keyboard.press('Escape');
  });

  await runner.check('5 & 6: Folded earlier answer looks clickable, Open out opens all exchanges, and action row buttons are cleanly separated', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${textIdB}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    // Switch to scrolled mode so we inspect the full margin .dl-foot action row as well.
    if (await page.locator('.book.turned.spread').count()) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.scrolled [data-block]');
    }
    await page.waitForTimeout(160);
    hold = null;
    calls = [];
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dlg .dl-line');
    await page.locator('.dlg .dl-line').fill('First question about the bell');
    await page.locator('.dlg .dl-line').press('Enter');
    await page.waitForSelector('.dlg .dl-a .ans-body');
    await page.locator('.dlg .dl-line').fill('Follow-up about the quay');
    await page.locator('.dlg .dl-line').press('Enter');
    await page.waitForSelector('.dlg .dl-fold');
    await page.waitForFunction(() => {
      const said = document.querySelector('.dlg .dl-said')?.innerText || '';
      const stop = [...document.querySelectorAll('.dlg .dl-foot button')].some((b) => b.textContent.trim() === 'Stop');
      return said.includes('Answer #2') && !stop;
    });

    // 5a. Folded earlier exchange has a visible disclosure cue (chevron ::before, border, pointer cursor).
    const foldStyle = await page.evaluate(() => {
      const f = document.querySelector('.dlg .dl-fold');
      const cs = getComputedStyle(f);
      const before = getComputedStyle(f, '::before');
      return {
        cursor: cs.cursor,
        borderBottomStyle: cs.borderBottomStyle,
        hasChevron: before.content !== 'none' && parseFloat(before.width) > 0,
      };
    });
    assert.equal(foldStyle.cursor, 'pointer', `Folded question must look clickable: ${JSON.stringify(foldStyle)}`);
    assert.notEqual(foldStyle.borderBottomStyle, 'none', `Folded question must carry a quiet rule: ${JSON.stringify(foldStyle)}`);
    assert.equal(foldStyle.hasChevron, true, `Folded question must show a disclosure chevron: ${JSON.stringify(foldStyle)}`);

    // 6. Action row buttons have clear spacing and subtle underlines so they do not run together.
    const footStyle = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.dlg .dl-foot > button:not([hidden])')].filter((b) => b.getBoundingClientRect().width > 0);
      const gaps = [];
      for (let i = 1; i < btns.length; i++) {
        const prev = btns[i - 1].getBoundingClientRect();
        const cur = btns[i].getBoundingClientRect();
        if (Math.abs(cur.top - prev.top) < 6) gaps.push(Math.round(cur.left - prev.right));
      }
      const underlined = btns.every((b) => getComputedStyle(b).textDecorationLine.includes('underline'));
      return { count: btns.length, minGap: gaps.length ? Math.min(...gaps) : 99, underlined };
    });
    assert.ok(footStyle.count >= 2, `Expected multiple footer actions: ${JSON.stringify(footStyle)}`);
    assert.ok(footStyle.minGap >= 10, `Footer actions must have clear room between them (>= 10px): ${JSON.stringify(footStyle)}`);
    assert.equal(footStyle.underlined, true, `Footer actions must carry subtle underlines for separation: ${JSON.stringify(footStyle)}`);

    // 5b. Open out unfolds EVERY exchange (no folded button inside .dl-out).
    await page.locator('.dlg .dl-open').click();
    await page.waitForSelector('.dl-out .dlg');
    const outCheck = await page.evaluate(() => ({
      folds: document.querySelectorAll('.dl-out .dl-fold').length,
      answers: document.querySelectorAll('.dl-out .dl-a').length,
      text: document.querySelector('.dl-out .dlg')?.innerText || '',
    }));
    assert.equal(outCheck.folds, 0, `Open out must show every exchange open: ${JSON.stringify(outCheck)}`);
    assert.equal(outCheck.answers, 2, `Open out must show both answers: ${JSON.stringify(outCheck)}`);
    assert.ok(outCheck.text.includes('Answer #1') && outCheck.text.includes('Answer #2'), 'Both answers visible in Open out');
  });

  await runner.check('No page errors', () => {
    assert.deepEqual(errors, [], `Page errors: ${errors.join('; ')}`);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
