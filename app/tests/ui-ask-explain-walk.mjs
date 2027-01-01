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

    // Margin card header in Proof must NOT append "inferred" via ::after.
    await page.waitForSelector('.book .margin .gloss .who');
    const inferredProof = await page.evaluate(() => {
      const who = document.querySelector('.book .margin .gloss.mk-inferred .who');
      return who ? getComputedStyle(who, '::after').content : '';
    });
    assert.ok(!/inferred/i.test(inferredProof), `Proof margin card must not show INFERRED: ${JSON.stringify(inferredProof)}`);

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
  });

  await runner.check('3 & 8: Facing pages 1920x1080: margin .ex-sign is readable (>= 165px, clear of turner & prose); double-clicking Explain asks once and stays open', async () => {
    await openFacing({ w: 1920, h: 1080, theme: 'proof', light: 'night' });
    hold = null;
    calls = [];
    const sel = await selectBlockText((r, mid) => r.left < mid);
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
    await page.waitForSelector('.book .margin .ex-sign .ex-sign-btn');
    const signInfo = await page.evaluate(() => {
      const sign = document.querySelector('.book .margin .ex-sign');
      const r = sign.getBoundingClientRect();
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const blkRects = [...document.querySelectorAll('.book .column [data-block]')]
        .flatMap((b) => [...b.getClientRects()])
        .filter((b) => b.width > 8 && b.height > 6 && b.right > col.left + 1 && b.left < col.right - 1);
      const overlapsProse = blkRects.some((b) => r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1);
      return { width: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right), overlapsProse };
    });
    assert.ok(signInfo.width >= 165, `1920 facing margin .ex-sign must be readable (>= 165px), got ${JSON.stringify(signInfo)}`);
    assert.ok(signInfo.left >= 24, `1920 facing .ex-sign must clear 24px turner strip: ${JSON.stringify(signInfo)}`);
    assert.equal(signInfo.overlapsProse, false, `1920 facing .ex-sign must not overlap prose: ${JSON.stringify(signInfo)}`);

    // Double-clicking .ex-sign also keeps the reopened Explain card open.
    await page.locator('.book .margin .ex-sign .ex-sign-btn').last().dblclick();
    await page.waitForSelector('.ex-leaf .ex-turn');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.ex-leaf').count(), 1, 'Double-clicking .ex-sign must keep Explain open');
    await page.keyboard.press('Escape');
  });

  await runner.check('4: Mordant 1280x800 facing pages: Explain on words near top of right page opens under its words on the right page, never over the left page', async () => {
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
      return { side: leaf.dataset.side, left: Math.round(lr.left), top: Math.round(lr.top), right: Math.round(lr.right), mid: Math.round(mid) };
    });
    assert.ok(pos.left >= pos.mid - 4, `Explain for top-right words must stay on the right page (never over left page): ${JSON.stringify(pos)}`);
    assert.ok(pos.top >= sel.bottom - 2, `Explain must sit under its chosen words (${sel.bottom}px): ${JSON.stringify(pos)}`);
    assert.equal(pos.side, 'below', `Expected side='below' under top-right words: ${JSON.stringify(pos)}`);
    await page.keyboard.press('Escape');
  });

  await runner.check('5 & 6: Folded earlier answer looks clickable, Open out opens all exchanges, and action row buttons are cleanly separated', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    // Switch to scrolled mode so we inspect the full margin .dl-foot action row as well.
    if (await page.locator('.book.turned.spread').count()) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.scrolled [data-block]');
    }
    hold = null;
    calls = [];
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dlg .dl-line:focus');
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
