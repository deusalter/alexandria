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
  ];

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  let agentMode = 'two';
  const summonLog = [];
  const threadTurns = new Map();
  await page.route('**/api/agents', (r) => r.fulfill({ json: agentMode === 'none' ? [] : mockAgents }));
  await page.route('**/api/summon', (r) => {
    const b = r.request().postDataJSON();
    summonLog.push(b);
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

    // 1. Unchosen Ask stands in the LEFT outer margin beside the left page whose words it takes.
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
        sendLabel: leaf.querySelector('.dl-send')?.textContent.trim(),
        askedOnLeft: asked ? (asked.left + asked.right) / 2 < mid : null,
        leafOnLeft: (lr.left + lr.right) / 2 < mid,
        overlapsAsked: asked ? !(lr.right <= asked.left + 1 || lr.left >= asked.right - 1) : false,
      };
    });
    assert.equal(unchosenPos.side, 'margin', `Unchosen Ask at 1920 facing must stand in outer margin: ${JSON.stringify(unchosenPos)}`);
    assert.equal(unchosenPos.askedOnLeft, true, 'Unchosen Ask anchors to the first visible left-page paragraph');
    assert.equal(unchosenPos.leafOnLeft, true, `Unchosen Ask must stand beside the left page whose words it takes: ${JSON.stringify(unchosenPos)}`);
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

    // Keep writing in Quick, Esc, reopen Ask -> Ask draft was moved (empty), Quick keeps the long draft.
    const longDraft = 'Why this letter, and why is the sister never allowed to answer it anywhere in the book?';
    await page.fill('.qk-leaf .qk-line', longDraft);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    assert.equal(await page.locator('.dl-leaf .dl-line').inputValue(), '', 'Ask must not keep a duplicate copy after moving words to Quick');
    await page.locator('.dl-leaf .dl-quick').click();
    await page.waitForSelector('.qk-leaf .qk-line');
    assert.equal(await page.locator('.qk-leaf .qk-line').inputValue(), longDraft, 'Switching back to Quick preserves the long unsent question');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qk-leaf', { state: 'detached' });

    // When Quick already holds unsent words and Ask has new unsent words, Quick keeps both.
    await selectSentence(1);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.locator('.selbar:not([hidden]) button:text-is("Ask")').click();
    await page.waitForSelector('.dl-leaf .dl-line:focus');
    await page.fill('.dl-leaf .dl-line', 'hm');
    await page.locator('.dl-leaf .dl-quick').click();
    await page.waitForSelector('.qk-leaf .qk-line');
    const mergedDraft = await page.locator('.qk-leaf .qk-line').inputValue();
    assert.ok(mergedDraft.includes('hm') && mergedDraft.includes(longDraft), `Switching to Quick must keep both drafts, got: ${JSON.stringify(mergedDraft)}`);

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

  await runner.check('1280x800 facing pages with nothing chosen: Ask makes room beside the page instead of covering prose, and restores facing pages on Esc', async () => {
    agentMode = 'two';
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day']]) {
      await page.goto('about:blank');
      await page.goto(`${base}/ui/index.html?fresh&theme=${theme}&light=${light}#reader/${textId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.book [data-block]');
      if (!(await page.locator('.book.turned.spread').count())) {
        await page.click('.read-foot button:text-is("Pages")');
        await page.waitForSelector('.book.turned.spread');
      }
      await page.keyboard.press('Alt+a');
      await page.waitForSelector('.dl-leaf .dl-line:focus');
      const geom = await page.evaluate(() => {
        const leaf = document.querySelector('.dl-leaf');
        const lr = leaf.getBoundingClientRect();
        const col = document.querySelector('.book .column').getBoundingClientRect();
        const foot = document.querySelector('.reading-host .read-foot')?.getBoundingClientRect();
        const rects = [...document.querySelectorAll('.book .column [data-block], .book .column .text-head')]
          .flatMap((el) => [...el.getClientRects()])
          .filter((r) => r.width > 4 && r.height > 4 && r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > col.top + 1 && r.top < col.bottom - 1);
        const overlapsText = rects.some((r) => !(lr.right <= r.left + 1 || lr.left >= r.right - 1 || lr.bottom <= r.top + 1 || lr.top >= r.bottom - 1));
        return {
          side: leaf.dataset.side,
          overlapsText,
          inViewport: lr.left >= 0 && lr.right <= innerWidth + 1 && lr.top >= 0 && lr.bottom <= innerHeight + 1,
          aboveFoot: !foot || foot.height <= 0 || lr.bottom <= foot.top + 1,
          leaf: { l: Math.round(lr.left), r: Math.round(lr.right), t: Math.round(lr.top), b: Math.round(lr.bottom) },
        };
      });
      assert.equal(geom.side, 'margin', `${theme} ${light} 1280x800 unchosen Ask must stand beside the page: ${JSON.stringify(geom)}`);
      assert.equal(geom.overlapsText, false, `${theme} ${light} 1280x800 unchosen Ask must not cover any words of the page: ${JSON.stringify(geom)}`);
      assert.equal(geom.inViewport, true, `${theme} ${light} 1280x800 unchosen Ask must stay in viewport: ${JSON.stringify(geom)}`);
      assert.equal(geom.aboveFoot, true, `${theme} ${light} 1280x800 unchosen Ask must stay above the foot: ${JSON.stringify(geom)}`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dl-leaf', { state: 'detached' });
      await page.waitForSelector('.book.turned.spread');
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
