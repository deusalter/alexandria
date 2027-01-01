#!/usr/bin/env node
// Regression suite for Ask, Explain, and Quick Ask composer labels, mouse submission,
// no-agent form hiding, Quick Ask choice inside Ask, and facing-page placement.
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
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ask-composer-'));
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

  const mockAgents = [
    { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
    { id: 'codex', installed: true, signedIn: true, version: '0.180.0' },
  ];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  let agentMode = 'two';
  let failNextQuick = false;
  const summonLog = [];
  const threadTurns = new Map();
  await page.route('**/api/agents', (r) => r.fulfill({ json: agentMode === 'none' ? [] : mockAgents }));
  await page.route('**/api/summon', (r) => {
    const b = r.request().postDataJSON();
    summonLog.push(b);
    if (failNextQuick && b.quick) {
      failNextQuick = false;
      return r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Connection dropped.' }) });
    }
    const agent = b.agent || 'claude';
    const isExplain = Boolean(b.explain);
    const threadId = b.threadId || (isExplain ? 'ex-comp-1' : 'ask-comp-1');
    const ansText = isExplain
      ? (b.explain.depth === 'followup' ? `Follow-up answer to: ${b.prompt}` : 'The harbour bell marks slack water before the ebb.')
      : (b.quick ? 'Quick answer: slack water.' : `Answer to: ${b.prompt}`);
    const qTurn = { id: `q-${summonLog.length}`, by: 'you', text: b.prompt || 'Explain', status: 'done' };
    const turn = { id: `t-${summonLog.length}`, by: agent, text: ansText, status: 'done', model: 'claude-sonnet-4-6' };
    const prev = threadTurns.get(threadId) || [];
    const turns = [...prev, qTurn, turn];
    threadTurns.set(threadId, turns);
    const thread = {
      id: threadId,
      kind: isExplain ? 'explain' : 'ask',
      agent,
      turns,
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId, turnId: turn.id, agent })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: ansText })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn })}\n\n`,
    ].join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  const selectSentence = async (blockIndex = 1) => {
    await page.evaluate((idx) => {
      const blk = document.querySelectorAll('.book [data-block]')[idx];
      const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      let node = null;
      while (walker.nextNode()) {
        const cur = walker.currentNode;
        if (!cur.parentElement?.closest('.pn') && cur.nodeValue.trim().length > 30) {
          node = cur;
          break;
        }
      }
      const range = document.createRange();
      range.setStart(node, 14);
      range.setEnd(node, Math.min(node.length, 62));
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      blk.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    }, blockIndex);
  };

  await runner.check('1920x1080 Proof night facing: Ask says Ask then Send by mouse, Quick inside Ask opens Quick Ask, and unchosen Ask stands beside the left page', async () => {
    agentMode = 'two';
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (!(await page.locator('.book.turned.spread').count())) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.spread');
    }

    // 1. Unchosen Ask at 1920 facing (<340px outer margin): stands at 340-420px on the facing page (or free space), never over the anchored left page.
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    const unchosenPos = await page.evaluate(() => {
      const leaf = document.querySelector('.dl-leaf');
      const lr = leaf.getBoundingClientRect();
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const asked = document.querySelector('.book .asked')?.getBoundingClientRect();
      return {
        side: leaf.dataset.side,
        width: Math.round(lr.width),
        sendLabel: leaf.querySelector('.dl-send')?.textContent.trim(),
        askedOnLeft: asked ? (asked.left + asked.right) / 2 < mid : null,
        leafOnRight: (lr.left + lr.right) / 2 >= mid,
        overlapsAsked: asked ? !(lr.right <= asked.left + 1 || lr.left >= asked.right - 1) : false,
      };
    });
    assert.ok(['facing', 'clear'].includes(unchosenPos.side), `Unchosen Ask at 1920 facing must stand on facing page or free space: ${JSON.stringify(unchosenPos)}`);
    assert.ok(unchosenPos.width >= 340 && unchosenPos.width <= 424, `Unchosen Ask at 1920 facing must be 340-420px wide: ${JSON.stringify(unchosenPos)}`);
    assert.equal(unchosenPos.askedOnLeft, true, 'Unchosen Ask anchors to the first visible left-page paragraph');
    assert.equal(unchosenPos.leafOnRight, true, `Unchosen Ask at 1920 facing stands across from the left page being read: ${JSON.stringify(unchosenPos)}`);
    assert.equal(unchosenPos.overlapsAsked, false, 'Unchosen Ask must not overlap its anchored words');
    assert.equal(unchosenPos.sendLabel, 'Ask', 'New question button must say Ask, not Answer');

    // Send first question with mouse click on "Ask", then follow-up says "Send" and sends with mouse click.
    await page.fill('.dl-leaf .dl-line', 'What marks slack water?');
    await page.locator('.dl-leaf .dl-send').click();
    await page.waitForSelector('.dl-leaf .dl-a .ans-body');
    assert.equal((await page.locator('.dl-leaf .dl-send').textContent()).trim(), 'Send', 'Follow-up button must say Send');
    await page.fill('.dl-leaf .dl-line', 'And when does the ebb start?');
    await page.locator('.dl-leaf .dl-send').click();
    await page.waitForFunction(() => document.querySelectorAll('.dl-leaf .dl-fold').length >= 1 && (document.querySelector('.dl-leaf .dl-a .ans-body')?.textContent || '').includes('And when does the ebb start?'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    // 2. Selecting words: .selbar has NO Quick Ask button; Quick choice lives inside the Ask box.
    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    const barLabels = await page.locator('.selbar:not([hidden]) button:not([hidden])').allTextContents();
    assert.equal(barLabels.some((t) => /quick/i.test(t)), false, `Selection bar must not add a Quick Ask button: ${JSON.stringify(barLabels)}`);
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.dl-leaf .dl-quick');
    await page.fill('.dl-leaf .dl-line', 'Why this');
    await page.locator('.dl-leaf .dl-quick').click();
    await page.waitForSelector('.qk-leaf .qk-line');
    assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), 'Why this', 'Switching to Quick carries the typed draft over');
    assert.equal((await page.locator('.qk-leaf .qk-send').textContent()).trim(), 'Ask', 'Quick Ask button says Ask');

    // Keep writing in Quick, Esc, reopen Ask -> Ask shares the moved draft (no older shorter copy wins), Quick still has it too.
    const longDraft = 'Why this letter, and why is the sister never allowed to answer it anywhere in the book?';
    await page.fill('.qk-leaf .qk-line', longDraft);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    assert.equal(await page.locator('.dl-leaf .dl-line').inputValue(), longDraft, 'Words moved to Quick must be found again in Ask (never replaced by older copy)');
    await page.locator('.dl-leaf .dl-quick').click();
    await page.waitForSelector('.qk-leaf .qk-line');
    assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), longDraft, 'Switching back to Quick preserves the long unsent question');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    // Two lines made with Shift+Enter stay two lines across Ask -> Quick -> Ask.
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.fill('.dl-leaf .dl-line', '');
    await page.type('.dl-leaf .dl-line', 'First line');
    await page.keyboard.press('Shift+Enter');
    await page.type('.dl-leaf .dl-line', 'Second line');
    await page.locator('.dl-leaf .dl-quick').click();
    await page.waitForSelector('.qk-leaf .qk-line');
    assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), 'First line\nSecond line', 'Two lines stay two lines in Quick Ask');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    assert.equal(await page.locator('.dl-leaf .dl-line').inputValue(), 'First line\nSecond line', 'Two lines stay two lines back in Ask');

    // @codex stays with its agent across Ask -> Quick -> Ask and strips @codex when sent.
    await page.fill('.dl-leaf .dl-line', '@codex what bell?');
    await page.locator('.dl-leaf .dl-quick').click();
    await page.waitForSelector('.qk-leaf .qk-line');
    assert.equal(await page.locator('.qk-leaf').getAttribute('data-agent'), 'codex', 'Quick Ask honors @codex agent');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    assert.equal(await page.locator('.dl-leaf .dl-line').inputValue(), '@codex what bell?');
    const logBeforeCodex = summonLog.length;
    await page.locator('.dl-leaf .dl-quick').click();
    await page.waitForSelector('.qk-leaf .qk-line');
    await page.locator('.qk-leaf .qk-send').click();
    await page.waitForSelector('.qk-leaf .qk-ans:not([hidden])');
    const codexCall = summonLog[logBeforeCodex];
    assert.equal(codexCall?.agent, 'codex', `@codex must route to codex, got: ${JSON.stringify(codexCall)}`);
    assert.equal(codexCall?.prompt, 'what bell?', `@codex handle must be stripped from prompt, got: ${JSON.stringify(codexCall)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    // A failed Quick question keeps its words when closed.
    failNextQuick = true;
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.fill('.qk-leaf .qk-line', 'Will this survive failure?');
    await page.locator('.qk-leaf .qk-send').click();
    await page.waitForSelector('.qk-leaf .qk-err:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    assert.equal(await page.locator('.dl-leaf .dl-line').inputValue(), 'Will this survive failure?', 'Failed Quick question must keep its words on close');
    await page.locator('.dl-leaf .dl-quick').click();
    await page.waitForSelector('.qk-leaf .qk-line');
    assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), 'Will this survive failure?');

    // Sending in Quick clears the draft so a sent question never comes back in Ask or Quick.
    await page.fill('.qk-leaf .qk-line', 'Meaning of breakwater?');
    await page.locator('.qk-leaf .qk-send').click();
    await page.waitForSelector('.qk-leaf .qk-ans:not([hidden])');
    assert.match(await page.locator('.qk-leaf .qk-ans').textContent(), /Quick answer/);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    assert.equal(await page.locator('.dl-leaf .dl-line').inputValue(), '', 'A sent Quick question must not come back in Ask');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });

    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), '', 'A sent Quick question must not come back in Quick Ask');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    // 3. Explain follow-up can be sent with the mouse via its Send button.
    await selectSentence(2);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-leaf .ex-follow-form .ex-send');
    assert.equal((await page.locator('.ex-leaf .ex-send').textContent()).trim(), 'Send', 'Explain follow-up button says Send');
    await page.fill('.ex-leaf .ex-follow', 'Why pale lanterns?');
    await page.locator('.ex-leaf .ex-send').click();
    await page.waitForFunction(() => (document.querySelector('.ex-leaf')?.textContent || '').includes('Follow-up answer to: Why pale lanterns?'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ex-leaf', { state: 'detached' });
  });

  await runner.check('1920x1080 Proof night facing with no agents: narrow Ask leaf hides .dl-form completely above No agent chosen', async () => {
    agentMode = 'none';
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=proof&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (!(await page.locator('.book.turned.spread').count())) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.spread');
    }
    await page.keyboard.press('Alt+a');
    await page.waitForSelector('.dl-leaf .dl-get:not([hidden])');
    const state = await page.evaluate(() => {
      const form = document.querySelector('.dl-leaf .dl-form');
      const get = document.querySelector('.dl-leaf .dl-get');
      const close = document.querySelector('.dl-leaf .dl-close');
      const gr = get.getBoundingClientRect();
      const cr = close.getBoundingClientRect();
      return {
        formHiddenAttr: form?.hidden,
        formDisplay: form ? getComputedStyle(form).display : null,
        lineVisible: Boolean(document.querySelector('.dl-leaf .dl-line')?.offsetParent),
        getVisible: gr.width > 0 && gr.height > 0,
        closeOverlapsGet: !(cr.right <= gr.left + 1 || cr.left >= gr.right - 1 || cr.bottom <= gr.top + 1 || cr.top >= gr.bottom - 1),
      };
    });
    assert.equal(state.formHiddenAttr, true, 'Form must carry hidden attribute when no agent is chosen');
    assert.equal(state.formDisplay, 'none', `Narrow bare Ask form must not override [hidden] with display: contents: ${JSON.stringify(state)}`);
    assert.equal(state.lineVisible, false, 'Disabled textarea must not be visible when no agent is chosen');
    assert.equal(state.getVisible, true, 'No agent chosen message must be visible');
    assert.equal(state.closeOverlapsGet, false, `Close button must not overlap no-agent text: ${JSON.stringify(state)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
  });

  await runner.check('Opening/closing Ask 3 times and turning right/left never shifts reading place (facing, single page, scrolled; 1280 and 1920)', async () => {
    agentMode = 'two';
    const firstVisibleBlock = () => page.evaluate(() => {
      const col = document.querySelector('.book .column')?.getBoundingClientRect();
      if (!col) return null;
      const run = document.querySelector('.page-run');
      const foot = document.querySelector('.read-foot .read-n')?.textContent?.trim() || '';
      for (const el of document.querySelectorAll('.book .column [data-block]')) {
        const rects = [...el.getClientRects()];
        if (rects.some((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > col.top + 1 && r.top < col.bottom - 1)) {
          return { block: el.dataset.block, foot, scrollTop: Math.round(run?.scrollTop || 0), colLeft: Math.round(col.left), colRight: Math.round(col.right) };
        }
      }
      return null;
    });

    const cases = [
      { label: '1280x800 Mordant facing', w: 1280, h: 800, theme: 'mordant', light: 'day', mode: 'facing' },
      { label: '1920x1080 Proof facing', w: 1920, h: 1080, theme: 'proof', light: 'night', mode: 'facing' },
      { label: '760x720 Mordant one-page', w: 760, h: 720, theme: 'mordant', light: 'day', mode: 'facing' },
      { label: '1280x800 Mordant scrolled', w: 1280, h: 800, theme: 'mordant', light: 'day', mode: 'scrolled' },
      { label: '1920x1080 Proof scrolled', w: 1920, h: 1080, theme: 'proof', light: 'night', mode: 'scrolled' },
    ];

    for (const c of cases) {
      await page.setViewportSize({ width: c.w, height: c.h });
      await page.goto('about:blank');
      await page.goto(`${base}/ui/index.html?fresh&theme=${c.theme}&light=${c.light}#reader/${textId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book [data-block]');
      const isTurned = (await page.locator('.reading-host.turning').count()) > 0;
      if (c.mode === 'facing' && !isTurned) {
        await page.click('.read-foot button:text-is("Pages")');
        await page.waitForSelector('.reading-host.turning .book [data-block]');
      } else if (c.mode === 'scrolled' && isTurned) {
        await page.click('.read-foot button:text-is("Scroll")');
        await page.waitForSelector('.reading-host:not(.turning) .book [data-block]');
      }

      if (c.mode === 'facing') {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(80);
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(80);
      } else {
        await page.evaluate(() => { document.querySelector('.page-run').scrollTop = 650; });
        await page.waitForTimeout(80);
      }

      const start = await firstVisibleBlock();
      assert.ok(start?.block, `${c.label}: found starting visible paragraph`);

      for (let round = 1; round <= 3; round++) {
        await page.keyboard.press('Alt+a');
        await page.waitForSelector('.dl-line:focus');
        const whileOpen = await firstVisibleBlock();
        assert.equal(whileOpen?.block, start.block, `${c.label} round ${round}: opening Ask must not move the first paragraph (${JSON.stringify({ start, whileOpen })})`);
        assert.equal(whileOpen?.colLeft, start.colLeft, `${c.label} round ${round}: opening Ask must not reflow the book (${JSON.stringify({ start, whileOpen })})`);
        assert.equal(whileOpen?.colRight, start.colRight, `${c.label} round ${round}: opening Ask must not narrow the book (${JSON.stringify({ start, whileOpen })})`);
        if (c.mode === 'facing' && c.w === 1280) {
          const geom = await page.evaluate(() => {
            const leaf = document.querySelector('.dl-leaf');
            const lr = leaf.getBoundingClientRect();
            const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
            const mid = host.left + host.width / 2;
            const col = document.querySelector('.book .column').getBoundingClientRect();
            const leftRects = [...document.querySelectorAll('.book .column [data-block]')]
              .flatMap((el) => [...el.getClientRects()])
              .filter((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < mid - 1 && r.bottom > col.top + 1 && r.top < col.bottom - 1);
            const coversLeft = leftRects.some((r) => !(lr.right <= r.left + 1 || lr.left >= r.right - 1 || lr.bottom <= r.top + 1 || lr.top >= r.bottom - 1));
            return { side: leaf.dataset.side, coversLeft };
          });
          assert.equal(geom.side, 'facing', `${c.label}: unchosen Ask at 1280 facing stands on the facing page (${JSON.stringify(geom)})`);
          assert.equal(geom.coversLeft, false, `${c.label}: unchosen Ask at 1280 facing never covers the left page being read (${JSON.stringify(geom)})`);
        }
        await page.keyboard.press('Escape');
        await page.waitForSelector('.dlg', { state: 'detached' });
        const afterClose = await firstVisibleBlock();
        assert.equal(afterClose?.block, start.block, `${c.label} round ${round}: closing Ask must stay at the exact same paragraph (${JSON.stringify({ start, afterClose })})`);
        assert.equal(afterClose?.foot, start.foot, `${c.label} round ${round}: page number must not drift (${JSON.stringify({ start, afterClose })})`);
      }

      if (c.mode === 'facing') {
        // Turn right and back left while Ask is open (wheel/keyboard on page): must move forward then return to exact starting paragraph.
        await page.keyboard.press('Alt+a');
        await page.waitForSelector('.dl-line:focus');
        await page.evaluate(() => document.querySelector('.book .column')?.focus());
        await page.keyboard.press('ArrowRight');
        await page.waitForSelector('.dl-leaf', { state: 'detached' });
        const afterRight = await firstVisibleBlock();
        assert.notEqual(afterRight?.block, start.block, `${c.label}: turning right moved to the next page (${JSON.stringify({ start, afterRight })})`);
        await page.keyboard.press('ArrowLeft');
        await page.waitForTimeout(80);
        const afterTurn = await firstVisibleBlock();
        assert.equal(afterTurn?.block, start.block, `${c.label}: turning right then left while Ask was open must return to the exact paragraph (${JSON.stringify({ start, afterTurn })})`);
        assert.equal(afterTurn?.foot, start.foot, `${c.label}: turning right then left must return to the exact page number (${JSON.stringify({ start, afterTurn })})`);
      }
    }
  });

  await runner.check('1280x800 Mordant day facing: chosen sentence opens Ask on the facing page off the prose being read', async () => {
    agentMode = 'two';
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (!(await page.locator('.book.turned.spread').count())) {
      await page.click('.read-foot button:text-is("Pages")');
      await page.waitForSelector('.book.turned.spread');
    }
    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    const geom = await page.evaluate(() => {
      const leaf = document.querySelector('.dl-leaf');
      const lr = leaf.getBoundingClientRect();
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const asked = document.querySelector('.book .asked')?.getBoundingClientRect();
      const askedOnLeft = asked ? (asked.left + asked.right) / 2 < mid : null;
      const leafOnLeft = (lr.left + lr.right) / 2 < mid;
      return {
        side: leaf.dataset.side,
        askedOnLeft,
        leafOnLeft,
        overlapsAsked: asked ? !(lr.right <= asked.left + 1 || lr.left >= asked.right - 1 || lr.bottom <= asked.top + 1 || lr.top >= asked.bottom - 1) : false,
      };
    });
    assert.equal(geom.side, 'facing', `1280x800 facing Ask must open on the facing page: ${JSON.stringify(geom)}`);
    assert.notEqual(geom.leafOnLeft, geom.askedOnLeft, `Ask leaf must sit on the opposite facing page from the selection: ${JSON.stringify(geom)}`);
    assert.equal(geom.overlapsAsked, false, 'Ask leaf must never cover the chosen sentence');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-leaf', { state: 'detached' });
  });

  await runner.check('1920x1080 Legenda night scrolled: Explain margin card Send button submits follow-up with mouse', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('about:blank');
    await page.goto(`${base}/ui/index.html?fresh&theme=legenda&light=night#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');
    if (await page.locator('.reading-host.turning').count()) {
      await page.click('.read-foot button:text-is("Scroll")');
      await page.waitForSelector('.reading-host:not(.turning) .book [data-block]');
    }
    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Explain")').click();
    await page.waitForSelector('.ex-card .ex-follow-form .ex-send');
    assert.equal((await page.locator('.ex-card .ex-send').textContent()).trim(), 'Send', 'Wide margin Explain follow-up button says Send');
    await page.fill('.ex-card .ex-follow', 'What about the quay?');
    await page.locator('.ex-card .ex-send').click();
    await page.waitForFunction(() => (document.querySelector('.ex-card')?.textContent || '').includes('Follow-up answer to: What about the quay?'));
  });

  assert.deepEqual(errors, [], `Page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close();
  if (srv) await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
